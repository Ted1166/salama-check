import { mkdir, readFile, writeFile } from "node:fs/promises";

const DIR = new URL("../data/", import.meta.url);
const USERS = new URL("users.json", DIR);
const COUNTERS = new URL("counters.json", DIR);

let users = new Map();
let counters = { alertsSent: 0, nudgesSent: 0, statusChecks: 0 };

async function readJson(url, fallback) {
    try {
        return JSON.parse(await readFile(url, "utf8"));
    } catch {
        return fallback;
    }
}

export async function load() {
    await mkdir(DIR, { recursive: true });
    const rows = await readJson(USERS, []);
    users = new Map(rows.map((row) => [row.did, row]));
    counters = { ...counters, ...(await readJson(COUNTERS, {})) };
}

async function persist() {
    await writeFile(USERS, JSON.stringify([...users.values()], null, 2));
    await writeFile(COUNTERS, JSON.stringify(counters, null, 2));
}

export async function enroll(did) {
    const existing = users.get(did);
    users.set(did, { ...(existing ?? { did, enrolledAt: Date.now() }), nextCheckAt: 0 });
    await persist();
}

export async function update(did, patch) {
    const row = users.get(did);
    if (!row) return;
    users.set(did, { ...row, ...patch });
    await persist();
}

export async function remove(did) {
    if (users.delete(did)) await persist();
}

export async function bump(key, amount = 1) {
    counters[key] = (counters[key] ?? 0) + amount;
    await persist();
}

export const get = (did) => users.get(did);
export const all = () => [...users.values()];
export const byChat = (chatId) => all().find((row) => row.chatId === chatId);

export function stats() {
    const rows = all();
    return {
        enrolled: rows.length,
        telegramLinked: rows.filter((row) => row.chatId).length,
        ...counters,
    };
}
