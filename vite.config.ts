import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error type error without @types/node package
import { cpSync } from "node:fs";

/** PDF.js loads character maps, fonts and decoders at run time; serve them from the app itself. */
const pdfjsAssets = () => ({
  name: "pdfjs-assets",
  buildStart() {
    for (const dir of ["cmaps", "standard_fonts", "wasm", "iccs"]) cpSync("node_modules/pdfjs-dist/" + dir, "public/pdfjs/" + dir, { recursive: true });
  },
});
// @ts-expect-error type error without @types/node package
import process from "node:process";
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [react(), pdfjsAssets()],
  // dvi2html imports the `buffer` package; keep Vite from treating it as the Node builtin.
  resolve: { alias: { buffer: "buffer/" } },
  worker: { format: "es" as const },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
