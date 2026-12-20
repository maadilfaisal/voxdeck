const { test } = require("node:test");
const assert = require("node:assert/strict");
const apps = require("../src/platform/desktop-apps");
apps.resolveApp = name => /^(chrome|browser|google chrome)$/i.test(name)
  ? { name: "Chrome", id: "google-chrome.desktop" } : null;
const { HandsFree } = require("../src/voice/handsfree");
const session = () => {
  const h = new HandsFree();
  return (text, review = false, now = 0) => h.consume({ text, review }, now);
};
test("dictation preserves words, separates sentences and treats commands literally", () => {
  const hear = session();
  assert.ok(hear("Start dictation.", true).notice);
  assert.equal(hear("Good morning.", true).literal, "Good morning.");
  assert.equal(hear("Close Firefox").literal, " Close Firefox");
  assert.equal(hear("Literal stop dictation").literal, " stop dictation");
  assert.ok(hear("Stop dictation.").notice);
  assert.equal(hear("Open Firefox").literal, undefined);
});
test("correction cannot change type into execution", () => {
  const hear = session();
  assert.ok(hear("Type the wrong words", true).review);
  assert.equal(hear("Correction, close Firefox.").text, "type close Firefox.");
  assert.ok(hear("Use that").notice);
});
test("a draft is single use and expires or clears on a new command", () => {
  const hear = session();
  hear("Type blue", true);
  assert.equal(hear("Use that.").text, "Type blue");
  assert.ok(hear("Use that").notice);
  for (const action of ["Discard that", "Open Chrome", "Never mind"]) {
    hear("Type blue", true);
    hear(action);
    assert.ok(hear("Use that").notice);
  }
  hear("Type blue", true);
  assert.ok(hear("Use that", false, 20000).notice);
});
test("correction cannot add search steps or accept an unknown operation", () => {
  const hear = session();
  hear("Search for cat", true);
  assert.equal(hear("Correction red apples").text, "Search for red apples");
  hear("Search for cat", true);
  assert.ok(hear("Correction dogs and open example.com").notice);
  for (const text of ["Press Enter", "Delete my files", "Open Chrome and search for music and click the first result"]) {
    hear(text, true);
    assert.ok(hear("Use that").notice);
  }
});
test("voice correction retains an explicit first-result request without adding one", () => {
  const hear = session();
  hear("Open Chrome and search for music and click on the first result", true);
  assert.equal(hear("Correction red apples.").text,
    "Open Chrome and search for red apples and click on the first result");
  hear("Open Chrome and search for music", true);
  assert.equal(hear("Correction jazz").text, "Open Chrome and search for jazz");
  hear("Search for music and click on the first result", true);
  assert.ok(hear("Accept draft.").notice);
});
test("unknown navigation cannot be approved and reset clears dictation", () => {
  const h = new HandsFree();
  h.consume({text:"Next time.", review:true});
  assert.ok(h.consume({text:"Accept draft."}).notice);
  h.consume({text:"Start dictation."});
  h.reset();
  assert.equal(h.consume({text:"Open Chrome."}).literal, undefined);
});
test("a second reading cannot silently switch domain or browser", () => {
  const { reconcile } = require("../src/voice/asr");
  const text = "Open Chrome and open example.org and start the typing test audit.";
  const alternative = "Open Chrome and open monkeytype.com and start the typing test on it.";
  assert.equal(reconcile(text, { alternative }).text, text);
  const matching = text.replace("example.org", "monkeytype.com");
  assert.equal(reconcile(matching, { alternative }).text, alternative);
  assert.equal(reconcile(matching, { alternative: alternative.replace("Chrome", "Firefox") }).text, matching);
});
test("start dictation and speak the first sentence without waiting", () => {
  const h = new HandsFree();
  assert.equal(h.consume({text:"Start dictation, open Chrome."}).literal,"open Chrome.");
  assert.equal(h.consume({text:"Next sentence."}).literal," Next sentence.");
  assert.ok(h.consume({text:"Stop dictation."}).notice);
  assert.equal(h.dictating,false);
  assert.equal(h.consume({text:"Start dictation."}).literal,undefined);
  assert.equal(h.consume({text:"Start dictation is a phrase."}).literal,"Start dictation is a phrase.");
});
