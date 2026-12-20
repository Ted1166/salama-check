import { connect } from "./lib.mjs";

const { t3n } = await connect();
const counts = new Map();
let total = 0;
let before = undefined;

for (; ;) {
    const page = await t3n.getActivityLog({ limit: 100, ...(before ? { before_seq: before } : {}) });
    for (const entry of page.entries) {
        total += 1;
        const label = `${entry.function}:${entry.outcome}`;
        counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    if (page.next_seq == null) break;
    before = page.next_seq;
}

console.log("total calls", total);
for (const [label, n] of [...counts.entries()].sort()) console.log(label, n);
