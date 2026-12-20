# Salama Check

A daily check-in for people who work or travel alone. The user taps "I am okay" on a schedule. If they miss it, their chosen contacts receive an SMS. The contact list lives inside a Terminal 3 enclave contract and nobody running the service can read it.

Salama Check is a convenience, not an emergency service.

## What runs where

| Part | What it is | Where it runs |
| --- | --- | --- |
| `contract/` | Rust contract compiled to WASM | Inside the T3N enclave, registered once from your laptop |
| `scripts/` | One-time setup and smoke tests | Your laptop, with Node |
| `server/` | Scheduler, Telegram bot, public stats | An always-on Node host (a small VPS, Render, Fly or Railway) |
| `web/` | The app people open | Built by Vite into static files, then hosted on any static host |

Vite is only the build tool for `web/`. `npm run dev` serves it locally and `npm run build` produces the `dist/` folder you upload.

## How it works

1. The user signs in with an email code, which creates their T3N identity.
2. The browser stores the record with `register`. Only the user can call it.
3. The user grants the scheduler agent `status` (no outbound hosts) and `alert` (Africa's Talking only).
4. The scheduler calls `status` and, when the contract says the user is overdue, calls `alert`. The contract checks cluster time itself, so the scheduler cannot trigger an alert early.
5. The contract reads the contacts and sends the SMS from inside the enclave.
6. Optional Telegram link: the user stores a one-time code in their own record with `link`, then sends `/link CODE` to the bot. The server verifies the code through `status`, which proves the user owns that identity. The bot sends a reminder before each check-in is due, with a button that calls `checkin` through a grant the user chose to give.
7. History reads the network's activity log for the user's own record.

## Setup order

1. `export T3N_API_KEY=...`
2. `cd scripts && npm install && node 01-connect.mjs` and confirm a `did:t3n:` prints.
3. `node 02-org-agent.mjs` creates the organisation and agent and funds the agent. Store the printed key as `AGENT_API_KEY`. It is shown once.
4. `cd ../contract && ./vendor-wit.sh && cargo test && cargo build --release --target wasm32-wasip2`
5. `cd ../scripts && node 03-deploy.mjs`
6. Export `AT_USERNAME` and `AT_API_KEY` (sandbox first), then `node 04-seed-secrets.mjs`.
7. Smoke test: `node 05-smoke-test.mjs` with `--register`, `--grant`, `--status`, `--checkin`, `--alert`, `--try-register`, `--link`, `--grant-checkin`, `--agent-checkin`.
8. `cd ../server && npm install && npm start`. Set `TELEGRAM_BOT_TOKEN` to enable the bot.
9. Copy `web/.env.example` to `web/.env`, fill the contract name, agent DID and bot name, then `cd ../web && npm install && npm run dev`.

`node scripts/06-usage.mjs` prints call counts from the activity log, which is the traction evidence for the submission. The logo is `web/public/logo.svg`; replace that one file.

## Not verified yet

Written against the T3 docs and the public reference contract without being run. Expect to adjust these first:

- **Vite and the SDK's WASM.** The quickstart warns the WASM component can break under Vite. Test sign-in alone before anything else. If it fails, the docs suggest isolating with a plain Node script first.
- **Who pays for user calls.** A call is billed to the identity that makes it. The user's own `register`, `checkin` and `status` calls may need credits on their identity. Ask T3 how sub-tenants or org funding cover this.
- **Contacts and plain `http`.** Placeholders only resolve user-profile fields, so this contract reads contacts from its own private map and calls plain `http`. The reference table says plain `http` allows no PII inline. If the alert call is refused, ask T3.
- **`http` interface shape and SDK signatures.** The `TenantClient` constructor, `createOrganisation`, `createAgent` result fields, `maps.entrySet`, `maps.update`, and the activity log timestamp field name are best guesses.
- **Email login.** `createEmailOtpAuthInput({ email, getOtpCode })` comes from a community repo.
- **Grant expiry.** Grants expire after 90 days. The app re-grants on every sign-in for registered users.

## Questions for the T3 team

1. Can a contract-stored value, such as a phone number in a private map, go out through `http` or `http-with-placeholders` without the plaintext entering WASM?
2. Who funds the credits for calls made from a user's own session?
3. Is there a supported way to run the SDK's WASM component in a Vite browser build?
