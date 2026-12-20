import { readFile, writeFile } from "node:fs/promises";
import {
    T3nClient,
    TenantClient,
    getNodeUrl,
    setEnvironment,
    loadWasmComponent,
    resolveTrustAnchor,
    eth_get_address,
    metamask_sign,
    createEthAuthInput,
} from "@terminal3/t3n-sdk";

export const TAIL = "salama-check";
export const ENV = process.env.T3N_ENV ?? "testnet";
setEnvironment(ENV);
export const NODE_URL = process.env.T3N_NODE_URL ?? getNodeUrl();
const STATE_FILE = new URL("../.state.json", import.meta.url);

export async function connect(keyName = "T3N_API_KEY") {
    const key = process.env[keyName];
    if (!key) throw new Error(`${keyName} is not set`);
    setEnvironment(ENV);
    const wasmComponent = await loadWasmComponent();
    const address = eth_get_address(key);
    const t3n = new T3nClient({
        trustAnchor: await resolveTrustAnchor(ENV),
        wasmComponent,
        handlers: { EthSign: metamask_sign(address, undefined, key) },
    });
    await t3n.handshake();
    const did = await t3n.authenticate(createEthAuthInput(address));
    return { t3n, tenantDid: did.value };
}

export function tenantClient(t3n, tenantDid) {
    return new TenantClient({ t3n, baseUrl: NODE_URL, tenantDid });
}

export function contractName(tenantDid) {
    return `z:${tenantDid.slice("did:t3n:".length)}:${TAIL}`;
}

export async function loadState() {
    try {
        return JSON.parse(await readFile(STATE_FILE, "utf8"));
    } catch {
        return {};
    }
}

export async function saveState(patch) {
    const next = { ...(await loadState()), ...patch };
    await writeFile(STATE_FILE, JSON.stringify(next, null, 2));
    return next;
}

const fail = (err) => {
  console.error("error:", err?.message ?? String(err), err?.code ?? "", err?.status ?? "", err?.reason ?? "");
  process.exit(1);
};
process.on("uncaughtException", fail);
process.on("unhandledRejection", fail);
