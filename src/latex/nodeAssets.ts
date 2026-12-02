// Test helper: loads the bundled TeX assets from public/tex using Node.
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { readTar, TexEngine, type TexAssets } from "./engine";

const dir = fileURLToPath(new URL("../../public/tex/", import.meta.url));
const gz = (name: string) => new Uint8Array(gunzipSync(readFileSync(dir + name)));

let engine: TexEngine | null = null;
export function nodeEngine(): TexEngine {
  if (!engine) {
    const assets: TexAssets = { wasm: gz("tex.wasm.gz"), core: gz("core.dump.gz"), files: readTar(gz("tex_files.tar.gz")) };
    engine = new TexEngine(assets);
  }
  return engine;
}
