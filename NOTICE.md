# Acknowledgements

VoxDeck is an independent derivative of [BOT-HARI-01/OpenDive v0.3.3](https://github.com/BOT-HARI-01/opendive/releases/tag/v0.3.3), distributed under the [MIT license](LICENSE). The starting point was the JavaScript shipped in the Linux release and its Linux accessibility helper. The upstream JavaScript includes TypeScript compiler helpers. This repository maintains the JavaScript directly.

VoxDeck adds Ubuntu-specific activation and launch helpers, multi-step local routing, speech worker supervision, endpoint overlap, repeat guards, a compact desktop bar and a source installer. It is unaffiliated with the upstream authors, Skydive, Freefall, OpenAI or Canonical.

Dependencies and model weights keep their respective licenses. They are downloaded separately.

- [whisper.cpp](https://github.com/ggml-org/whisper.cpp) and [Whisper](https://github.com/openai/whisper) provide final recognition. The [Small English quantized model](https://huggingface.co/ggerganov/whisper.cpp/blob/main/ggml-small.en-q5_1.bin) is fetched by digest.
- [Moonshine English](https://github.com/moonshine-ai/moonshine) provides partial transcripts through [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). The model archive includes its license.
- Electron, Node.js libraries, Python wheels and distribution packages include separate notices. Review those notices before redistributing a binary build.
