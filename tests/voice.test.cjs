const { test } = require("node:test");
const assert = require("node:assert/strict");
const { ContinuousVoiceListener } = require("../src/voice/recorder");
function listener(result = { text: "Open Files" }) {
  const l = new ContinuousVoiceListener({
    preRollMs: 400,
    silenceMs: 630,
    overlapLocalFinal: true,
    earlyTranscribe: async () => result,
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

const { cleanTranscript } = require("../src/voice/asr");
test("echoed stop and navigation phrases count once", () => {
  for (const s of [
    "Stop. Stop.",
    "Stop! Stop!",
    "stop stop stop",
    "VoxDeck, stop, stop.",
  ])
    assert.equal(cleanTranscript(s).toLowerCase(), "stop");
  assert.equal(cleanTranscript("Zoom in zoom in zoom in"), "Zoom in");
  assert.equal(cleanTranscript("Press enter. Press enter."), "Press enter");
});
test("echo filtering preserves dictation, negatives and compound commands", () => {
  for (const s of [
    "Type stop stop",
    "Do not stop",
    "Stop. Open Chrome.",
    "Type yes yes",
    "Open Files and open Calculator",
  ])
    assert.equal(cleanTranscript(s), s);
});

const { needsReview } = require("../src/voice/asr");
test("uncertain wording stays editable and high-confidence agreement runs", () => {
  assert.equal(needsReview("Type blue", "Type glue", false), true);
  assert.equal(needsReview("Type blue", "Type blue", true), true);
  assert.equal(needsReview("Search for maps", "", false), true);
  assert.equal(needsReview("Open Firefox and search for music", "Open Firefox and search for movies", false), true);
  assert.equal(needsReview("Type Blue.", "type blue", false), false);
  assert.equal(needsReview("Scroll down", "", true), false);
  assert.equal(needsReview("Start. Start.", "", false), true);
});
test("review survives the speculative transcription boundary", async () => {
  const l = listener({ text: "Type blue", review: true });
  l.feed(13);
  assert.equal((await l.earlyForUtteranceEnd()).review, true);
});
test("speech normalization keeps explicit domains and quoted payloads intact", () => {
  assert.equal(cleanTranscript("Open Chrome. Open Chrome."), "Open Chrome");
  assert.equal(cleanTranscript("Open Chrome and OpenGitHub.com"), "Open Chrome and open GitHub.com");
  for (const text of ["Open Chrome and OpenAI.com", "Open Firefox and open OpenGitHub.com",
    "Type OpenGitHub.com", "Search for OpenGitHub.com", "Open Chrome and OpenFoo.org"])
    assert.equal(cleanTranscript(text), text);
});
test("broadband background may overlap, tonal endings cannot", () => {
  let seed = 32;
  const noise = Buffer.alloc(960);
  for (let i = 0; i < noise.length; i += 2) {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    noise.writeInt16LE(seed >>> 31 ? 175 : -175, i);
  }
  for (const tonal of [false, true]) {
    const l = listener();
    l.collector.noiseFloor = 175;
    for (let i = 0; i < 13; i++) {
      if (tonal && i === 7) l.feed(1, 175);
      else l.collector.push(noise);
    }
    assert.equal(!!l.earlyForUtteranceEnd(), !tonal);
  }
});
test("fragments cannot trigger a planner and stop ambiguity is bounded", () => {
  const { ambiguousStop } = require("../src/voice/asr");
  assert.equal(ambiguousStop("Start. Start."), true);
  for (const text of ["Start Calculator", "Start", "Type start start", "Restart. Start."])
    assert.equal(ambiguousStop(text), false);
  for (const text of ["Next time.", "Presenter", "Open absentappxyz"])
    assert.equal(needsReview(text), true);
  assert.equal(needsReview("Press Enter"), false);
  assert.equal(needsReview("Please type a test", "Please type the test"), true);
});
test("quiet onset adapts only after a quiet baseline", () => {
  for (const floor of [0, 95]) {
    const l = new ContinuousVoiceListener({overlapLocalFinal: true});
    for (const v of [...Array(12).fill(floor), 155, 230, 210]) {
      const frame = Buffer.alloc(960);
      for (let i = 0; i < frame.length; i += 2) frame.writeInt16LE(v, i);
      l.collector.push(frame);
    }
    assert.equal(l.collector.speechDetected, floor === 0);
  }
});
test("literal comparison retains word boundaries and operators", () => {
  assert.equal(needsReview("Type a part", "Type apart", false), true);
  assert.equal(needsReview("Search for C++", "Search for C", false), true);
  assert.equal(needsReview("Search for jazz.", "search for jazz", false), false);
});
test("dictation uses the current mode at speech onset and overlaps decoding", async () => {
  let active = false;
  const l = new ContinuousVoiceListener({
    silenceMs: 630, preRollMs: 400, overlapLocalFinal: true,
    isDictating: () => active,
    earlyTranscribe: async () => ({ text: "A sentence.", dictation: true })
  });
  function feed(n, volume) {
    const frame = Buffer.alloc(960);
    for (let i=0; i<960; i+=2) frame.writeInt16LE(volume, i);
    for (let i=0; i<n; i++) {
      l.collector.push(frame);
      l.maybeStartEarlyTranscription();
    }
  }
  feed(12,0);
  active=true;
  feed(95,1000);
  feed(4,0);
  const first = l.earlyCurrent;
  assert.ok(first);
  feed(5,0);
  assert.equal(l.collector.done,false);
  feed(6,1000);
  assert.equal(first.controller.signal.aborted,true);
  feed(10,0);
  assert.equal(l.collector.done,false);
  feed(1,0);
  assert.equal(l.collector.reason,"silence");
  assert.equal((await l.earlyForUtteranceEnd()).dictation,true);
  l.collector = l.makeCollector();
  active=false;
  feed(14,1000);
  feed(15,0);
  assert.equal(l.collector.done,false);
});
