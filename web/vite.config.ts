import { defineConfig } from "vitest/config";
import preact from "@preact/preset-vite";

/** Woher die fertige Seite laden darf. Kommt ein Dienst dazu, muss er hier stehen, sonst sperrt ihn der Browser. */
const POLICY = [
  "default-src 'self'", "base-uri 'none'", "object-src 'none'", "form-action 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "worker-src 'self' blob:",
  "connect-src 'self' data: blob: https://tiles.openfreemap.org https://s3.amazonaws.com https://overpass-api.de https://overpass.private.coffee https://ovp.dresel.systems",
].join("; ");

export default defineConfig({
  plugins: [preact(), {
    name: "policy", apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: POLICY }, injectTo: "head-prepend" }],
  }],
  base: "./",
  build: { outDir: "dist", target: "es2022", chunkSizeWarningLimit: 1500 },
  server: { proxy: { "/api.php": "http://127.0.0.1:8099" } },
  test: { include: ["tests/*.test.ts"], testTimeout: 30000 },
});
