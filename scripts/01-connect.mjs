import { connect, tenantClient, saveState } from "./lib.mjs";

const { t3n, tenantDid } = await connect();
const tenant = tenantClient(t3n, tenantDid);
const me = await tenant.tenant.me();
await saveState({ tenantDid });
console.log("connected as", tenantDid);
console.log(JSON.stringify(me));
