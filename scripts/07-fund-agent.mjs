import { toBaseUnits } from "@terminal3/t3n-sdk";
import { connect, loadState } from "./lib.mjs";

const amount = Number(process.env.AMOUNT ?? 20);
const state = await loadState();
const { t3n } = await connect();
await t3n.fundAgent(state.agentDid, toBaseUnits(amount));
console.log("funded agent with", amount, "credits");
