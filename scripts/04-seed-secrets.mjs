import { connect, tenantClient } from "./lib.mjs";

const username = process.env.AT_USERNAME;
const apiKey = process.env.AT_API_KEY;
const host = process.env.AT_HOST ?? "api.sandbox.africastalking.com";
if (!username || !apiKey) throw new Error("AT_USERNAME and AT_API_KEY are required");

const { t3n, tenantDid } = await connect();
const tenant = tenantClient(t3n, tenantDid);

const value = JSON.stringify({
    host,
    username,
    api_key: apiKey,
    ...(process.env.AT_PATH ? { path: process.env.AT_PATH } : {}),
  ...(process.env.AT_SENDER ? { sender: process.env.AT_SENDER } : {}),
});
await tenant.maps.entrySet("secrets", "africastalking", value);
console.log("seeded sms credentials for", host);
