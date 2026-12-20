const { test } = require("node:test");
const assert = require("node:assert/strict");
const apps = require("../src/platform/desktop-apps");
apps.resolveApp = name => {
  const id = {calculator:"calc",files:"files",chrome:"google-chrome"}[name.toLowerCase()];
  return id ? {id:id+".desktop",name} : null;
};
const { Incremental } = require("../src/voice/incremental");
const router = require("../src/platform/sequence");

test("only stable words go to the field, with exactly one space at each join", async () => {
  const stream = new Incremental(true,true);
  let typed = "";
  for (const text of ["The meeting","The meetings","The meeting starts","The meeting starts at","The meeting starts at noon."])
    await stream.offer(text, job => { typed += job.literal; return true; });
  assert.equal(typed," The meeting starts at");
  await stream.finish();
  const result = stream.remainder({literal:" The meeting starts at noon."});
  assert.equal(typed+result.literal," The meeting starts at noon.");
});

test("inline mode and command-like words stay literal", async () => {
  const stream = new Incremental(false,false);
  const jobs = [];
  for (const text of ["Start dictation open files","Start dictation open files and then open calculator"])
    await stream.offer(text, job => {jobs.push(job);return true;});
  assert.deepEqual(jobs,[{text:"type open files",literal:"open files",route:null}]);
  assert.ok(stream.remainder({literal:"Open folders instead."}).notice);
});

test("controls, destructive text, and unfinished commands stay out of early execution", async () => {
  for (const [mode,text] of [[true,"Stop dictation."],[true,"Please stop listening"],[true,"sudo reboot now"],
    [false,"Type open calculator and open files"],[false,"Open files and close calculator"],
    [false,"Search for cats and open files"],[false,"Open calculator and"],[false,"Close files and open calculator"]]) {
    const stream = new Incremental(mode,false);
    let count=0;
    for(let i=0;i<3;i++) await stream.offer(text,()=>{count++;return true;});
    assert.equal(count,0,text);
  }
});

test("launches require two boundaries and are removed once from the final plan", async () => {
  const stream = new Incremental(false,false);
  const jobs = [];
  const text = "Open calculator, and then open files and open chrome";
  for(let i=0;i<5;i++) await stream.offer(text, job=>{jobs.push(job.route.steps[0].app.id);return true;});
  assert.deepEqual(jobs,["calc.desktop","files.desktop"]);
  assert.deepEqual(stream.remainder({},router.plan(text)).route.steps.map(s=>s.app.id),["google-chrome.desktop"]);
  assert.ok(stream.remainder({},router.plan("open files")).notice);
  assert.ok(stream.remainder({review:true},router.plan(text)).notice);
});

test("browser launch folded into a final search keeps the search exactly once", async () => {
  const stream = new Incremental(false,false);
  for(let i=0;i<2;i++) await stream.offer("Open Chrome and search for cats",()=>true);
  assert.deepEqual(stream.ids,["google-chrome.desktop"]);
  const route={steps:[{kind:"search",app:{id:stream.ids[0]},query:"cats"}]};
  assert.deepEqual(stream.remainder({},route).route,route);
});

test("final waits for an outstanding insertion and never retries uncertain input", async () => {
  const stream = new Incremental(true,false);
  let release, calls=0;
  const execute=()=>new Promise(resolve=>{calls++;release=resolve;});
  stream.offer("Good morning",execute);
  stream.offer("Good morning everyone",execute);
  stream.offer("Good morning everyone here",execute);
  const done=stream.finish();
  await Promise.resolve();
  release(false);
  assert.equal(await done,false);
  assert.ok(stream.remainder({literal:"Good morning everyone."}).notice);
  await stream.offer("Good morning everyone again",execute);
  assert.equal(calls,1);
});
