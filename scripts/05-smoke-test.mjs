import { readFile } from "node:fs/promises";
import { fanOutGrant, getContractVersion, invoke } from "@terminal3/t3n-sdk";
import { connect, contractName, loadState, NODE_URL } from "./lib.mjs";

const flag = process.argv[2];
const state = await loadState();
const { t3n, tenantDid } = await connect();
const name = contractName(tenantDid);
const version = await getContractVersion(NODE_URL, name);
const hosts = [process.env.AT_HOST ?? "api.sandbox.africastalking.com"];

const run = (fn, input = {}) =>
    t3n.executeAndDecode({ contract_id: name, contract_version: version, function_name: fn, input });

const asAgent = (fn, input = {}) =>
    invoke({
        baseUrl: NODE_URL,
        apiKey: process.env.AGENT_API_KEY,
        request: { contract_id: name, contract_version: version, function_name: fn, pii_did: tenantDid, input },
    });

if (flag === "--register") {
    const sample = JSON.parse(await readFile(new URL("../docs/sample-registration.json", import.meta.url), "utf8"));
    console.log(await run("register", sample));
} else if (flag === "--register-fast") {
  const sample = JSON.parse(await readFile(new URL("../docs/sample-registration-fast.json", import.meta.url), "utf8"));
  console.log(await run("register", sample));
} else if (flag === "--grant") {
    const base = { grantee: state.agentDid, contract_id: name, scopes: [] };
    await t3n.updateMemberDelegation([
        ...fanOutGrant({ ...base, allowed_hosts: hosts }, ["alert"]),
        ...fanOutGrant({ ...base, allowed_hosts: [] }, ["status"]),
    ]);
    console.log("granted alert and status to", state.agentDid);
} else if (flag === "--alert-self") {
  console.log(JSON.stringify(await run("alert")));
} else if (flag === "--status") {
    console.log(JSON.stringify(await asAgent("status")));
} else if (flag === "--alert") {
    console.log(JSON.stringify(await asAgent("alert")));
} else if (flag === "--checkin") {
    console.log(await run("checkin"));
} else if (flag === "--try-register") {
    try {
        await asAgent("register", {});
        console.log("unexpected: register succeeded");
    } catch (err) {
        console.log("register refused, as expected:", err.message);
    }
} else if (flag === "--forget") {
    console.log(await run("forget"));
} else {
    console.log("usage: --register | --grant | --status | --alert | --checkin | --try-register | --forget");
}
