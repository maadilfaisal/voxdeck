const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ContinuousVoiceListener } = require("../src/voice/recorder");
function listener() {
  const l = new ContinuousVoiceListener({
    preRollMs: 400,
    silenceMs: 630,
    overlapLocalFinal: true,
    earlyTranscribe: async () => ({ text: "Open Files" }),
  });
  l.feed = (n, volume = 0) => {
    const b = Buffer.alloc(960);
    for (let i = 0; i < 960; i += 2)
      b.writeInt16LE(i % 4 ? volume : -volume, i);
    for (let i = 0; i < n; i++) {
      l.collector.push(b);
      l.maybeStartEarlyTranscription();
    }
  };
  l.feed(16, 900);
  l.feed(8);
  assert(l.earlyCurrent);
  assert(!l.collector.done);
  return l;
}
test("a mid-sentence pause cannot commit a partial command", () => {
  const l = listener(),
    first = l.earlyCurrent;
  l.feed(7);
  assert(!l.collector.done);
  l.feed(4, 900);
  assert(first.controller.signal.aborted);
  l.feed(21);
  assert(l.collector.done);
  assert(l.earlyForUtteranceEnd());
});
test("a quiet consonant invalidates speculative audio", () => {
  const l = listener();
  l.feed(13, 130);
  assert.equal(l.earlyForUtteranceEnd(), undefined);
});
test("padded audio matches actual duration before reusing the result", async () => {
  const l = listener();
  l.feed(13);
  assert.equal(
    l.earlyCurrent.pcmBytes + l.earlyCurrent.pad,
    l.collector.pcm().length,
  );
  assert.equal((await l.earlyForUtteranceEnd()).text, "Open Files");
});
