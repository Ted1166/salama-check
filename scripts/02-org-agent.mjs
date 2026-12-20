import { connect, saveState } from "./lib.mjs";
import { toBaseUnits } from "@terminal3/t3n-sdk";

const credits = Number(process.env.AGENT_CREDITS ?? 5);
const didOf = (x) =>
  typeof x === "string" ? x : x?.value ?? x?.did ?? x?.orgDid ?? x?.org_did ?? x?.agentDid?.value ?? x?.agentDid ?? x?.agent_did;

const { t3n, tenantDid } = await connect();

const org = await t3n.createOrganisation("salama-check");
console.log("createOrganisation result:", JSON.stringify(org));
const orgDid = didOf(org);

const created = await t3n.createAgent(orgDid, "salama-scheduler");
console.log("createAgent result (copy the key now, it is shown once):");
console.log(JSON.stringify(created, null, 2));
const agentDid = didOf(created);

await saveState({ tenantDid, orgDid, agentDid });
console.log("saved orgDid and agentDid to .state.json");

await t3n.fundAgent(agentDid, toBaseUnits(credits));
console.log("funded agent with", credits, "credits");
