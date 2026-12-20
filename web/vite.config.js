import { defineConfig } from "vite";
import wasm from "vite-plugin-wasm";
import topLevelAwait from "vite-plugin-top-level-await";

const NODE = process.env.VITE_T3N_PROXY_TARGET ?? "https://cn-api.sg.testnet.t3n.terminal3.io";

export default defineConfig({
  plugins: [wasm(), topLevelAwait()],
  optimizeDeps: { exclude: ["@terminal3/t3n-sdk"] },
  build: { target: "esnext" },
  server: {
    proxy: {
      "/t3n": {
        target: NODE,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on("proxyRes", (proxyRes, req) => {
            if (!String(req.url).includes("/api/trust-manifest")) return;
            const names = String(req.headers.cookie || "")
              .split(";")
              .map((part) => part.split("=")[0].trim())
              .filter(Boolean);
            if (names.length === 0) return;
            const expired = names.map((name) => `${name}=; Path=/; Max-Age=0`);
            const fresh = proxyRes.headers["set-cookie"] || [];
            proxyRes.headers["set-cookie"] = [...expired, ...fresh];
          });
        },
        cookieDomainRewrite: "",
        rewrite: (path) => path.replace(/^\/t3n/, ""),
      },
    },
  },
});
