# Salama Check

A daily "I am okay" check-in. If the check-ins stop, a scheduler agent asks a Terminal 3 contract whether the user is overdue, and the contract sends an alert to the contacts the user chose. The contacts are stored in a private map that only the contract can read, and no contract function returns them.

Testnet demo. Not an emergency service.

## Status

Working on testnet:

- The contract deploys, stores the sealed record, and decides for itself whether a user is overdue, using cluster time and the stored check-in time.
- The scheduler agent holds two permissions (`status`, `alert`). Calling `register` as the agent is refused (HTTP 403).
- The scheduler fires an alert with no manual step. The alert request leaves the enclave carrying the stored number. In testing the receiver is a request catcher.
- The web app (English and Swahili) supports email-code sign-in, setup, check-in, a History tab built from the network activity log, and Telegram linking with a QR code.

Not working yet:

- Live SMS. The gateway is not connected, so alerts are not delivered to phones.
- Onboarding brand-new users. A new email identity starts with zero credit and its first request fails with `InsufficientCredit` (required 10,000,000,000 base units). Existing T3 identities can sign in.

## Layout

- `contract/` Rust contract for `wasm32-wasip2`: register, checkin, status, link, alert, forget
- `scripts/` setup and test scripts, run in numeric order
- `server/` scheduler, Telegram bot, public stats
- `web/` Vite front end (a same-origin proxy to the T3 node is required, see below)

## Run it

1. Claim a key and credits from the Terminal 3 docs, then `export T3N_API_KEY=...`
2. `cd scripts && npm install && node 01-connect.mjs`
3. `node 02-org-agent.mjs` creates the organisation and agent. The agent key is shown once; export it as `AGENT_API_KEY`. Then fund the agent: `AMOUNT=500 node 07-fund-agent.mjs`
4. `cd ../contract && ./vendor-wit.sh && cargo test && cargo build --release --target wasm32-wasip2` (add `--features fast` only for local timing tests)
5. `cd ../scripts && node 03-deploy.mjs <wasm path> <new version>` registers the contract and re-points both maps to the new contract id
6. `AT_HOST=<host> AT_USERNAME=<name> AT_API_KEY=<key> node 04-seed-secrets.mjs`
7. `node 05-smoke-test.mjs` with `--register`, `--grant`, `--status`, `--alert`
8. `cd ../server && npm install && npm start` (needs `AGENT_API_KEY`)
9. `cd ../web && cp .env.example .env`, fill in the contract name and agent DID, then `npm install && npm run dev`

## Things we learned

- One credit is 1,000,000 base units. Agent calls are charged to the agent's own balance. Calls with outbound HTTP cost far more than ordinary ones.
- Placeholders resolve only user-profile fields, so contact numbers live in a contract-held map and go out through plain `http`.
- Host calls take map keys and caller ids as bytes, not strings.
- The T3 node blocks browser calls from other origins (CORS) and uses a node-affinity cookie, so the app needs a same-origin proxy with cookie handling. See `web/vite.config.js`.
- The activity log, plus `custom` labels set by the contract, is how the History tab is built.
- Adding a user to an organisation requires that the user already exists, which only happens after a completed email sign-in.

## Safety

Salama Check is a convenience. Do not rely on it as an emergency service.
