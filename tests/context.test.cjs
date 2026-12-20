const {test} = require("node:test");
const assert = require("node:assert/strict");
const apps = require("../src/platform/desktop-apps");
apps.resolveApp = name => /^(?:calculator|firefox)$/i.test(name) ? {name,id:name+".desktop"} : null;
const {plain, fieldKey, shorthand} = require("../src/voice/context");
const {needsReview} = require("../src/voice/asr");

test("automatic typing needs a verified editable non-secret field", () => {
  const focused={role:"text",control:"/edit",editable:true};
  const snapshot={ok:true,window:"app:1",focused};
  const key=fieldKey(snapshot);
  assert.ok(key);
  for (const change of [{password:true},{sensitive:true},{terminal:true},{role:"terminal"},{editable:false},{control:""}])
    assert.equal(fieldKey({...snapshot,focused:{...focused,...change}}),null);
  assert.notEqual(fieldKey({...snapshot,window:"app:2"}),key);
  assert.notEqual(fieldKey({...snapshot,focused:{...focused,control:"/other"}}),key);
  for(const bad of [null,{}, {...snapshot,ok:false},{...snapshot,window:""}]) assert.equal(fieldKey(bad),null);
});

test("commands and spoken mode controls stay out of automatic typing",()=>{
  for(const text of ["Open Firefox","Stop listening","Stop dictation.","Command mode","Automatic mode","Please press enter","Search for jazz","Back to Firefox","Next tab","sudo reboot","Hello\nworld","Type hello","Start dictation Hello","Cancel task","Close Calculator"])
    assert.equal(plain(text),false,text);
  for(const text of ["The meeting starts at noon.","Please let me know tomorrow.","We should open Firefox later.","Hello world","Calculator"])
    assert.equal(plain(text),true,text);
});

test("app shorthand uses installed apps and protects names inside text fields",()=>{
  assert.equal(shorthand("Calculator.",false),"open Calculator");
  assert.equal(needsReview("Calculator.", "", false),false);
  assert.equal(needsReview("Calculator.", "", true),true);
  assert.equal(shorthand("Calculator.",true),null);
  assert.equal(shorthand("back to Firefox",true),"open Firefox");
  for(const text of ["back to Unknown","calculate something","Firefox and delete files","Back to https://example.org"]) assert.equal(shorthand(text,false),null);
});
