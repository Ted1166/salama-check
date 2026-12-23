import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { NODE_URLS, getContractVersion, invoke } from "@terminal3/t3n-sdk";
import * as store from "./store.js";
import * as telegram from "./telegram.js";
import { loadFunded, onboard } from "./onboarding.js";

const ENV = process.env.T3N_ENV ?? "testnet";
const NODE_URL = process.env.T3N_NODE_URL ?? NODE_URLS[ENV];
const PORT = Number(process.env.PORT ?? 8787);
const ORIGIN = process.env.ALLOWED_ORIGIN ?? "*";
const TICK_MS = Number(process.env.TICK_SECONDS ?? 300) * 1000;
const DID_PATTERN = /^did:t3n:[0-9a-f]{40}$/;
const CODE_PATTERN = /^[A-Za-z0-9]{6,16}$/;
const HOLD_MS = 6 * 3600 * 1000;
const CLAIM_TTL_MS = 10 * 60 * 1000;

const pending = new Map();
let contract = null;
let version = null;

async function resolveContract() {
    if (process.env.CONTRACT_NAME) return process.env.CONTRACT_NAME;
    const state = JSON.parse(await readFile(new URL("../../.state.json", import.meta.url), "utf8"));
    return `z:${state.tenantDid.slice("did:t3n:".length)}:salama-check`;
}

async function resolveOrg() {
  if (process.env.ORG_DID) return process.env.ORG_DID;
  const state = JSON.parse(await readFile(new URL("../../.state.json", import.meta.url), "utf8"));
  return state.orgDid;
}

async function call(fn, did) {
    version = version ?? (await getContractVersion(NODE_URL, contract));
    return invoke({
        baseUrl: NODE_URL,
        apiKey: process.env.AGENT_API_KEY,
        request: { contract_id: contract, contract_version: version, function_name: fn, pii_did: did, input: {} },
    });
}

async function checkUser(user) {
    const now = Date.now();
    await store.bump("statusChecks");
    const status = await call("status", user.did);
  console.log(new Date().toISOString(), "status", status.state);

    if (status.state === "unregistered") {
        await store.remove(user.did);
        return;
    }
    if (status.state === "due") {
        const result = await call("alert", user.did);
        const sent = result.sent ?? 0;
    console.log(new Date().toISOString(), "alert sent to", sent, "contacts");
        if (sent > 0) {
            await store.bump("alertsSent", sent);
            if (user.chatId) await telegram.send(user.chatId, "You missed your check-in, so your contacts were notified. Tap below when you are safe.", true);
        }
        await store.update(user.did, { nextCheckAt: now + HOLD_MS });
        return;
    }
    if (status.state === "alerted") {
        await store.update(user.did, { nextCheckAt: now + HOLD_MS });
        return;
    }

    const remainingMs = status.seconds_until_due * 1000;
    const nudgeLeadMs = (status.grace_hours + 2) * 3600 * 1000;
    let nextCheckAt = now + remainingMs + 5000;
    const patch = {};

    if (user.chatId && (user.nudgedUntil ?? 0) < now) {
        if (remainingMs <= nudgeLeadMs) {
            await telegram.send(user.chatId, "Time to check in. Tap below so your contacts are not notified.", true);
            await store.bump("nudgesSent");
            patch.nudgedUntil = now + status.interval_hours * 3600 * 1000;
        } else {
            nextCheckAt = Math.min(nextCheckAt, now + remainingMs - nudgeLeadMs + 1000);
        }
    }
    await store.update(user.did, { ...patch, nextCheckAt });
}

async function tick() {
    const now = Date.now();
    for (const user of store.all()) {
        if ((user.nextCheckAt ?? 0) > now) continue;
        try {
            await checkUser(user);
        } catch (err) {
            console.error("check failed for one user:", err.status ?? "", err.reason ?? err.message);
            await store.update(user.did, { nextCheckAt: now + 15 * 60 * 1000 });
        }
    }
}

async function onMessage(chatId, text) {
    if (text.startsWith("/link")) {
        const code = text.split(/\s+/)[1] ?? "";
        const claim = pending.get(code);
        if (!CODE_PATTERN.test(code) || !claim || claim.expires < Date.now()) {
            return telegram.send(chatId, "That code is not valid or has expired. Start again from Settings in the app.");
        }
        try {
            const status = await call("status", claim.did);
            if (status.link_code !== code) throw new Error("mismatch");
            pending.delete(code);
            await store.update(claim.did, { chatId, nudgedUntil: 0, nextCheckAt: 0 });
            return telegram.send(chatId, "Linked. You will get a reminder here before each check-in is due.");
        } catch {
            return telegram.send(chatId, "Could not verify that code. Start again from Settings in the app.");
        }
    }
    return telegram.send(chatId, "Salama Check. Open the app, go to Settings, choose Link Telegram, then send the code here as: /link CODE");
}

async function onCallback(chatId, callbackId, data) {
    const user = store.byChat(chatId);
    if (!user || data !== "checkin") return telegram.answer(callbackId, "Not linked.");
    try {
        await call("checkin", user.did);
        await store.update(user.did, { nextCheckAt: 0, nudgedUntil: 0 });
        return telegram.answer(callbackId, "Checked in.");
    } catch {
        return telegram.answer(callbackId, "Check-in from Telegram is not enabled. Open the app to check in.");
    }
}

function reply(res, code, body) {
    res.writeHead(code, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": ORIGIN,
        "Access-Control-Allow-Headers": "Content-Type",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    });
    res.end(JSON.stringify(body));
}

async function readJson(req) {
    let raw = "";
    for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 2048) throw new Error("body too large");
    }
    return JSON.parse(raw || "{}");
}

await store.load();
contract = await resolveContract();
const org = await resolveOrg();
await loadFunded();

createServer(async (req, res) => {
    if (req.method === "OPTIONS") return reply(res, 204, {});
    try {
        if (req.method === "POST" && req.url === "/enroll") {
            const { did } = await readJson(req);
            if (!DID_PATTERN.test(did ?? "")) return reply(res, 400, { error: "invalid did" });
            if (!store.get(did) && store.count() >= Number(process.env.MAX_ENROLLED ?? 200)) return reply(res, 429, { error: "full" });
            try {
              const check = await call("status", did);
              if (check.state === "unregistered") return reply(res, 400, { error: "no record" });
            } catch {
              return reply(res, 400, { error: "not authorised" });
            }
            await store.enroll(did);
            return reply(res, 200, { enrolled: true });
        }
        if (req.method === "POST" && req.url === "/telegram/claim") {
            const { did, code } = await readJson(req);
            if (!DID_PATTERN.test(did ?? "") || !CODE_PATTERN.test(code ?? "") || pending.size > 1000) {
                return reply(res, 400, { error: "invalid claim" });
            }
            pending.set(code, { did, expires: Date.now() + CLAIM_TTL_MS });
            return reply(res, 200, { pending: true, enabled: telegram.enabled });
        }
        if (req.method === "POST" && req.url === "/onboard") {
      const { did } = await readJson(req);
      const result = await onboard(did, req.socket.remoteAddress ?? "unknown", org);
      return reply(res, result.code, result.body);
    }
    if (req.method === "GET" && req.url === "/stats") return reply(res, 200, store.stats());
        if (req.method === "GET" && req.url === "/health") return reply(res, 200, { ok: true });
        return reply(res, 404, { error: "not found" });
    } catch {
        return reply(res, 400, { error: "bad request" });
    }
}).listen(PORT, () => console.log("listening on", PORT));

setInterval(() => tick().catch((err) => console.error("tick error:", err.message)), TICK_MS);
tick().catch((err) => console.error("tick error:", err.message));
telegram.poll({ onMessage, onCallback });
