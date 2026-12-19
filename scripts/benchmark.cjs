const { ContinuousVoiceListener, encodeWav } = require("../src/voice/recorder");
const { createTranscriber } = require("../src/voice/asr");
const { readFileSync } = require("node:fs");
const { setTimeout: delay } = require("node:timers/promises");
const asr = createTranscriber({ provider: "moonshine" });
function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  return Math.round((sorted[Math.floor(mid)] + sorted[Math.ceil(mid) - 1]) / 2);
}
async function benchmark(paths) {
  const optimized = [],
    baseline = [];
  let same = 0,
    skipped = 0;
  for (const path of paths) {
    const listener = new ContinuousVoiceListener({
      silenceMs: 630,
      preRollMs: 400,
      maxMs: 30000,
      overlapLocalFinal: true,
      earlyTranscribe: (wav, opts) => asr.transcribe(wav, opts),
    });
    const audio = Buffer.concat([
      Buffer.alloc(9600),
      readFileSync(path),
      Buffer.alloc(38400),
    ]);
    const c = listener.collector;
    for (let i = 0; i < audio.length && !c.done; i += 960) {
      c.push(audio.subarray(i, i + 960));
      if (!c.done) listener.maybeStartEarlyTranscription();
    }
    const overlap = listener.earlyCurrent?.pad / 32 || 0;
    const early = listener.earlyForUtteranceEnd();
    if (!early) {
      skipped++;
      continue;
    }
    await delay(overlap);
    const start = performance.now();
    const result = await early;
    if (!result?.text) {
      skipped++;
      continue;
    }
    optimized.push(performance.now() - start);
    const next = performance.now();
    const full = await asr.transcribe(encodeWav(c.pcm()));
    baseline.push(performance.now() - next);
    if (result.text === full.text) same++;
  }
  if (!baseline.length)
    throw Error("No eligible utterances. Check audio and endpoint detection.");
  console.log({
    pairs: baseline.length,
    identical: same,
    skipped,
    baselineMedianMs: median(baseline),
    overlapMedianMs: median(optimized),
  });
}
benchmark(process.argv.slice(2)).catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
