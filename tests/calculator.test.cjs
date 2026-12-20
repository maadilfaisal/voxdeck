const {test}=require("node:test");
const assert=require("node:assert/strict");
const calc=require("../src/platform/calculator");
const {plain}=require("../src/voice/context");
const {needsReview}=require("../src/voice/asr");

test("spoken arithmetic stays local even when Calculator has an editable display",()=>{
  for(const [text,equation] of [
    ["add 3 and 5 in calculator","3+5"],
    ["Add three and five strictly on the calculator.","3+5"],
    ["Open Calculator and then add 3 and 5","3+5"],
    ["Add 5 to 3","5+3"],
    ["please subtract 3 from 5","5-3"],
    ["What is twenty-one minus eight?","21-8"],
    ["Calculate 3.5 × 2","3.5*2"],
    ["Divide 10 by 2","10/2"],
    ["7 times 8","7*8"],
    ["3+5","3+5"]
  ]) {
    assert.equal(calc.parse(text)?.equation,equation,text);
    assert.equal(plain(text),false,text);
    assert.equal(needsReview(text),false,text);
  }
});
test("dictation, searches and launches stay separate from calculator operations",()=>{
  for(const text of ["type add 3 and 5","Open Calculator","search for 3+5","I added three and five","calculator","close Calculator"])
    assert.equal(calc.parse(text),null,text);
});
test("malformed Calculator actions cannot be passed to a shell or retried by a planner",async()=>{
  for(const text of ["add 3 and 5 and send in Calculator","divide 10 and 2","calculate 3+5; touch test","add 3 and 5 and 9 in Calculator"])
    assert.ok(calc.parse(text)?.error,text);
  await assert.rejects(calc.run({equation:"3+5; echo error"},new AbortController().signal),/two numbers/);
});
