import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fundUser } from "./funder.js";

const DIR = new URL("../data/", import.meta.url);
const FILE = new URL("funded.json", DIR);
const CREDITS = Number(process.env.ONBOARD_CREDITS ?? 0);
const DAILY_CAP = Number(process.env.ONBOARD_DAILY_CAP ?? 10);
const PER_IP = Number(process.env.ONBOARD_PER_IP ?? 3);
const DAY = 24 * 3600 * 1000;
const DID_PATTERN = /^did:t3n:[0-9a-f]{40}$/;

let funded = {};
const pending = new Set();
const ipHits = new Map();

export async function loadFunded() {
  await mkdir(DIR, { recursive: true });
  try {
    funded = JSON.parse(await readFile(FILE, "utf8"));
  } catch {
    funded = {};
  }
}

export async function onboard(did, ip, orgDid) {
  if (!(CREDITS > 0)) return { code: 503, body: { error: "onboarding is not enabled" } };
  if (!DID_PATTERN.test(did ?? "")) return { code: 400, body: { error: "invalid did" } };
  if (funded[did]) return { code: 200, body: { funded: true, already: true } };
  if (pending.has(did)) return { code: 409, body: { error: "in progress" } };

  const now = Date.now();
  const today = Object.values(funded).filter((t) => now - t < DAY).length;
  if (today >= DAILY_CAP) return { code: 429, body: { error: "daily limit reached" } };
  const hits = (ipHits.get(ip) ?? []).filter((t) => now - t < DAY);
  if (hits.length >= PER_IP) return { code: 429, body: { error: "too many requests" } };
  hits.push(now);
  ipHits.set(ip, hits);

  pending.add(did);
  try {
    await fundUser(did, CREDITS, orgDid);
    funded[did] = now;
    await writeFile(FILE, JSON.stringify(funded, null, 2));
    console.log(new Date().toISOString(), "onboarded", did);
    return { code: 200, body: { funded: true } };
  } catch (err) {
    console.error("onboarding failed:", String(err?.message ?? err).slice(0, 200));
    return { code: 502, body: { error: "funding failed" } };
  } finally {
    pending.delete(did);
  }
}
