import {
    T3nClient,
    getNodeUrl,
    setEnvironment,
    loadWasmComponent,
    resolveTrustAnchor,
    createEmailOtpAuthInput,
    getContractVersion,
    fanOutGrant,
} from "@terminal3/t3n-sdk";

const ENV = import.meta.env.VITE_T3N_ENV ?? "testnet";
export const CONTRACT = import.meta.env.VITE_CONTRACT_NAME;
export const AGENT_DID = import.meta.env.VITE_AGENT_DID;
export const SERVER = import.meta.env.VITE_SERVER_URL;
export const BOT = import.meta.env.VITE_TELEGRAM_BOT;
const ALERT_HOST = import.meta.env.VITE_ALERT_HOST ?? "api.sandbox.africastalking.com";


const FALLBACK_ORIGIN = "https://cn-api.sg.testnet.t3n.terminal3.io";
let proxyInstalled = false;

function installNodeProxy(nodeUrl) {
  if (proxyInstalled) return;
  proxyInstalled = true;
  const origins = new Set([FALLBACK_ORIGIN]);
  try {
    origins.add(new URL(nodeUrl).origin);
  } catch {}
  const realFetch = window.fetch.bind(window);
  const rewrite = (url) => {
    for (const origin of origins) {
      if (url.startsWith(origin)) return `${window.location.origin}/t3n${url.slice(origin.length)}`;
    }
    return url;
  };
  window.fetch = (input, init) => {
    if (typeof input === "string") return realFetch(rewrite(input), init);
    if (input instanceof URL) return realFetch(rewrite(input.href), init);
    const next = rewrite(input.url);
    return next === input.url ? realFetch(input, init) : realFetch(new Request(next, input), init);
  };
}

let client = null;
let userDid = null;
let version = null;

export const did = () => userDid;

let inflight = null;

async function makeClient() {
  setEnvironment(ENV);
  installNodeProxy(getNodeUrl());
  console.info("[t3] loading wasm");
  const wasmComponent = await loadWasmComponent();
  console.info("[t3] fetching trust manifest");
  const trustAnchor = await resolveTrustAnchor(ENV);
  console.info("[t3] trust manifest ok");
  return new T3nClient({ trustAnchor, wasmComponent, handlers: {} });
}

async function attemptSignIn(email, getOtpCode) {
  let otpAsked = false;
  let onboarded = false;
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const local = await makeClient();
    try {
      console.info("[t3] handshake");
      await local.handshake();
      console.info("[t3] handshake ok, requesting email code");
      const result = await local.authenticate(
        createEmailOtpAuthInput({
          email,
          getOtpCode: (...args) => {
            otpAsked = true;
            return getOtpCode(...args);
          },
        }),
      );
      client = local;
      userDid = result.value;
      version = await getContractVersion(getNodeUrl(), CONTRACT);
      return userDid;
    } catch (err) {
      lastError = err;
      const found = /account=([0-9a-fA-F]{40})/.exec(String((err && err.message) || ""));
      if (/InsufficientCredit/i.test(String((err && err.message) || "")) && found && !onboarded) {
        onboarded = true;
        console.info("[t3] new account needs credit, requesting onboarding");
        await onboard(`did:t3n:${found[1].toLowerCase()}`);
        continue;
      }
      console.warn(`sign-in attempt ${attempt} failed:`, err && err.message);
      const retryable = !otpAsked && /handshake|session/i.test(String((err && err.message) || ""));
      if (!retryable) throw err;
    }
  }
  throw lastError;
}

export function signIn(email, getOtpCode) {
  if (!inflight) {
    client = null;
    userDid = null;
    version = null;
    inflight = attemptSignIn(email, getOtpCode).finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export function signOut() {
    client = null;
    userDid = null;
    version = null;
}

async function run(fn, input = {}) {
  const out = await client.executeAndDecode({
    contract_id: CONTRACT,
    contract_version: version,
    function_name: fn,
    input,
  });
  client
    .getBalance()
    .then((b) => console.info("[t3] balance after", fn, Number(b.available) / 1e6, "credits"))
    .catch(() => {});
  return out;
}

export const status = () => run("status");
export const checkin = () => run("checkin");
export const register = (data) => run("register", data);
export const link = (code) => run("link", { code });
export const forget = () => run("forget");

function grants(functions, hosts) {
    return fanOutGrant({ grantee: AGENT_DID, contract_id: CONTRACT, scopes: [], allowed_hosts: hosts }, functions);
}

export function grantScheduler() {
    return client.updateMemberDelegation([...grants(["alert"], [ALERT_HOST]), ...grants(["status"], [])]);
}

export function grantCheckin() {
    return client.updateMemberDelegation(grants(["checkin"], []));
}

async function post(path, body) {
    const res = await fetch(`${SERVER}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`${path} failed`);
    return res.json();
}

export const onboard = (did) => post("/onboard", { did });
export const enroll = () => post("/enroll", { did: userDid });
export const claimTelegram = (code) => post("/telegram/claim", { did: userDid, code });

export async function publicStats() {
    const res = await fetch(`${SERVER}/stats`);
    if (!res.ok) throw new Error("stats failed");
    return res.json();
}

export async function history() {
    const page = await client.getActivityLog({ limit: 100 });
    return page.entries
        .filter((entry) => entry.custom?.op !== "status" && entry.function !== "member-delegation-get")
        .map((entry) => ({
            at: entry.timestamp_ms ?? entry.at_ms ?? entry.ts_ms ?? entry.timestamp ?? null,
            by: entry.caller_type === "agent" ? "scheduler" : "you",
            fn: entry.function,
            outcome: entry.outcome,
        }));
}
