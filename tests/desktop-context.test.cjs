const {test}=require("node:test");
const assert=require("node:assert/strict");
const {DesktopContext,takeover}=require("../src/platform/desktop-context");
const {FrameBus}=require("../src/platform/capture");
const {diffGray}=require("../src/core/frameDiff");

test("a transient screen replacement invalidates a pending plan even if the view returns",()=>{
  const state=new DesktopContext(), bus=new FrameBus(1);
  state.watch(bus,data=>({data,width:16,height:16}),diffGray);
  for(const n of [0,255,0]) bus.push(Buffer.alloc(256,n),16,16);
  assert.equal(state.revision,2);
  assert.equal(bus.frames.length,1);
});

test("manual movement cancels a pending action while expected movement is ignored",async()=>{
  let pos={x:0,y:0}, cancelled=0;
  const watch=takeover(()=>pos,()=>cancelled++);
  try {
    watch.expect(200,100);
    pos={x:200,y:100};
    await new Promise(resolve=>setTimeout(resolve,45));
    assert.equal(cancelled,0);
    pos={x:201,y:100};
    await new Promise(resolve=>setTimeout(resolve,45));
    assert.equal(cancelled,1);
  } finally { watch.stop(); }
});
