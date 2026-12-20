import { readFile } from "node:fs/promises";
import { connect, tenantClient, saveState, TAIL } from "./lib.mjs";

const wasmPath = process.argv[2] ?? "../contract/target/wasm32-wasip2/release/salama_check.wasm";
const version = process.argv[3] ?? "0.1.0";

const { t3n, tenantDid } = await connect();
const tenant = tenantClient(t3n, tenantDid);

const wasm = await readFile(new URL(wasmPath, import.meta.url));
const registered = await tenant.contracts.register({ tail: TAIL, version, wasm });
const contractId = registered.contract_id;
console.log("registered version", version, "as contract id", contractId);

const access = { writers: { only: [contractId] }, readers: { only: [contractId] } };

for (const tail of ["records", "secrets"]) {
  try {
    await tenant.maps.update(tail, access);
    console.log("updated map access for", tail);
  } catch (err) {
    console.log("update failed for", tail, ":", String(err?.message ?? err).slice(0, 200));
    await tenant.maps.create({ tail, visibility: "private", ...access });
    console.log("created map", tail);
  }
}

await saveState({ tenantDid, contractId, version });
