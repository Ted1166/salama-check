import { connect } from "./lib.mjs";

const show = (v) => JSON.stringify(v, (k, x) => (typeof x === "bigint" ? x.toString() : x), 2);
const { t3n } = await connect();
console.log("balance", show(await t3n.getBalance()));
console.log("usage", show(await t3n.getUsage({ limit: 30 })));
