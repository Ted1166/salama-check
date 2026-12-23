import { toBaseUnits } from "@terminal3/t3n-sdk";
import { connect, loadState } from "./lib.mjs";

const did = process.argv[2];
const credits = Number(process.argv[3] ?? 0);
if (!/^did:t3n:[0-9a-f]{40}$/.test(did ?? "") || !(credits > 0)) {
  console.log("usage: node 10-onboard.mjs <did:t3n:...> <credits>");
  process.exit(1);
}

const state = await loadState();
const { t3n } = await connect();
try {
  await t3n.addOrganisationMember(state.orgDid, did);
  console.log("added as organisation member");
} catch (err) {
  console.log("add member:", String(err?.message ?? err).slice(0, 160));
}
await t3n.fundAgent(did, toBaseUnits(credits), { fromOrg: state.orgDid });
console.log("funded", did, "with", credits, "credits from the organisation");
