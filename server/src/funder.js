import {
  T3nClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  toBaseUnits,
} from "@terminal3/t3n-sdk";

const ENV = process.env.T3N_ENV ?? "testnet";
let session = null;

async function connect() {
  const key = process.env.T3N_API_KEY;
  if (!key) throw new Error("T3N_API_KEY is not set");
  setEnvironment(ENV);
  const wasmComponent = await loadWasmComponent();
  const address = eth_get_address(key);
  const t3n = new T3nClient({
    trustAnchor: await resolveTrustAnchor(ENV),
    wasmComponent,
    handlers: { EthSign: metamask_sign(address, undefined, key) },
  });
  await t3n.handshake();
  await t3n.authenticate(createEthAuthInput(address));
  return t3n;
}

export async function fundUser(did, credits, orgDid) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      if (!session) session = connect();
      const t3n = await session;
      try {
        await t3n.addOrganisationMember(orgDid, did);
      } catch (err) {
        if (!/already|member/i.test(String(err?.message ?? err))) throw err;
      }
      await t3n.fundAgent(did, toBaseUnits(credits), { fromOrg: orgDid });
      return;
    } catch (err) {
      session = null;
      if (attempt === 1) throw err;
    }
  }
}
