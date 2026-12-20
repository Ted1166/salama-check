import { getContractVersion, invoke } from "@terminal3/t3n-sdk";
import { connect, contractName, NODE_URL } from "./lib.mjs";

const mode = process.argv[2] ?? "status";
const { t3n, tenantDid } = await connect();
const name = contractName(tenantDid);
const version = await getContractVersion(NODE_URL, name);

const balance = async () => BigInt((await t3n.getBalance()).available);
const credits = (x) => (Number(x) / 1e6).toFixed(3);
const asAgent = (fn) =>
  invoke({
    baseUrl: NODE_URL,
    apiKey: process.env.AGENT_API_KEY,
    request: { contract_id: name, contract_version: version, function_name: fn, pii_did: tenantDid, input: {} },
  });

const b0 = await balance();
const b1 = await balance();
console.log("cost of one balance read:", credits(b0 - b1), "credits");

if (mode !== "alert-only") for (let i = 0; i < 5; i++) await asAgent("status");
const b2 = await balance();
console.log("5 agent status calls, charged to tenant:", credits(b1 - b2), "credits");

if (mode === "alert" || mode === "alert-only") {
  try {
    console.log(JSON.stringify(await asAgent("alert")));
  } catch (err) {
    console.log("alert failed:", err?.status ?? "", err?.reason ?? err?.message);
  }
  const b3 = await balance();
  console.log("1 agent alert, charged to tenant:", credits(b2 - b3), "credits");
}
