#!/bin/sh
# Downloads the all-MiniLM-L6-v2 model (Apache-2.0) used by "search by meaning" into
# src-tauri/resources/minilm. It is bundled into the app and is too large to keep in git.
set -eu
dir="$(dirname "$0")/../src-tauri/resources/minilm"
base="https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2/resolve/1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
mkdir -p "$dir"
cd "$dir"
for f in config.json tokenizer.json model.safetensors; do
  [ -f "$f" ] || curl -sSfL --retry 3 -o "$f" "$base/$f"
done
shasum -a 256 -c <<SUMS
953f9c0d463486b10a6871cc2fd59f223b2c70184f49815e7efbcab5d8908b41  config.json
be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037  tokenizer.json
53aa51172d142c89d9012cce15ae4d6cc0ca6895895114379cacb4fab128d9db  model.safetensors
SUMS
