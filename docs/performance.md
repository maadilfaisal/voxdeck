# Performance measurements

## Measuring the wait

A pause in speech gives the decoder a head start. After 240 ms of quiet, the recorder supplies Whisper with the audio collected so far plus zero padding up to the expected endpoint. The normal endpoint remains 630 ms, with an additional 150 ms for longer speech. Nothing is dispatched before the endpoint.

If speech resumes, the predicted length is wrong, or a 10 ms tail block exceeds the quiet threshold, the early result is discarded. Full recognition then runs on the collected waveform. This favors accuracy over latency in noisy conditions. Canceled inference may still occupy the speech worker briefly.

## Development measurements

The test host used Ubuntu 24.04, an Intel Core i5-8400H, four inference threads, English Whisper Small Q5_1 and CPU inference. Twelve synthetic commands were passed through the recorder. The harness gave speculative recognition the expected remaining pause, timed the residual wait, then decoded the entire recorded buffer again for comparison.

- Median residual wait with conventional decoding was 952 ms.
- Median residual wait with speculative decoding was 599.5 ms.
- The two methods produced identical text in 12 of 12 pairs. A separate 25-clip baseline matched 23 expected phrases after punctuation and case normalization.
- Ten requests to focus a running Chrome window on an isolated X display had a median dispatch time of approximately 4 ms. A test window manager acknowledged the requests. This excludes compositor animation, network load, and rendering.

These are single-machine development observations, not release guarantees. The voice samples were synthetic. They did not cover different accents, microphones, sustained background noise or a representative speech corpus. A complete interaction includes the end-of-speech pause and action completion. There was no head-to-head product benchmark.

## Rechecking behavior

Run `npm test` to verify endpoint cancellation, quiet-tail rejection, padding, ordering and duplicate prevention. For a local comparison on your own recordings, run `python3 scripts/benchmark.py path/to/*.wav`. It accepts 16 kHz mono PCM16, starts the local workers, never opens the microphone, and reports aggregate timings and transcript agreement. Do not upload personal recordings.
