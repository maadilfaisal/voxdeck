#!/usr/bin/env bash
# User-level installation. Run from a permanent checkout.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ "$EUID" -ne 0 ]] || { echo "Run this as your desktop user."; exit 1; }
[[ "$(uname -m)" == x86_64 ]] || { echo "This installer targets x86-64 Ubuntu."; exit 1; }
for tool in node npm curl cc cmake pkg-config sha256sum python3; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. See README.md."; exit 1; }
done
node -e 'const [a,b]=process.versions.node.split(".").map(Number);if(a<22||a===22&&b<12)throw Error("Use Node 22.12 or newer")'
mkdir -p .cache models
download() {
  local path="$1" hash="$2" url="$3"
  if [[ -e "$path" ]] && echo "$hash  $path" | sha256sum -c --status; then return; fi
  curl --proto '=https' --proto-redir '=https' -fL --retry 3 "$url" -o "$path.part"
  echo "$hash  $path.part" | sha256sum -c -
  mv "$path.part" "$path"
}
npm ci --ignore-scripts --omit=optional --no-fund --no-audit
node node_modules/electron/install.js
npm run build:native
npm test
if [[ "${1:-}" == "--text-only" ]]; then
  echo "Ready. Run npm start -- --text-only"
  exit 0
fi
/usr/bin/python3 -m venv .venv
.venv/bin/pip install --only-binary=:all: -r speech/requirements.txt
rev=96ec4d9823e9d0211944172da35f9f29134af990
download .cache/whisper.tar.gz 4d46e659151f31535b3947e322a58b0c604d3cbe93dfb284294e989a19d25ad7 "https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/$rev"
tar xzf .cache/whisper.tar.gz -C .cache
cmake -S ".cache/whisper.cpp-$rev" -B .cache/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_CURL=OFF
cmake --build .cache/build --target whisper-server -j "${BUILD_JOBS:-2}"
install -m 755 .cache/build/bin/whisper-server native/whisper-server
download models/ggml-small.en-q5_1.bin bfdff4894dcb76bbf647d56263ea2a96645423f1669176f4844a1bf8e478ad30 https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en-q5_1.bin
download .cache/moonshine.tar.bz2 43232c1d13013d37317163baec3135bd771a186a4356f28c889bab453bb0e891 https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-moonshine-base-en-quantized-2026-02-27.tar.bz2
tar xjf .cache/moonshine.tar.bz2 -C .cache
for f in encoder_model.ort decoder_model_merged.ort tokens.txt; do
  install -m 644 ".cache/sherpa-onnx-moonshine-base-en-quantized-2026-02-27/$f" "models/$f.new"
  mv "models/$f.new" "models/$f"
done
download .cache/parakeet.tar.bz2 6fc4426b54aa549a0019b8a75b8dea59164e71790a37ac56a045ad57f915f714 https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2
mkdir -p models/parakeet
tar xjf .cache/parakeet.tar.bz2 -C models/parakeet --strip-components=1 --wildcards '*/README.md' '*/tokens.txt' '*/encoder.int8.onnx' '*/decoder.int8.onnx' '*/joiner.int8.onnx'
python3 scripts/launcher.py
echo "Ready. Open VoxDeck in Applications or run npm start."
