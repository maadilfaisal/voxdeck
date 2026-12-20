"use strict";

const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { desktopEnv } = require("./desktop-apps");
const binary = "/usr/bin/gnome-calculator";
const numbers = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const operators = {add:"+",subtract:"-",multiply:"*",divide:"/",plus:"+",minus:"-",times:"*", "multiplied by":"*", "divided by":"/", x:"*", "+":"+", "-":"-", "*":"*", "/":"/"};
const invalid = {error:"Please give Calculator two numbers and one operation, such as “add 3 and 5”."};

function parse(raw) {
  if (!raw || raw.length > 300 || /[\x00-\x1f\x7f]/.test(raw)) return null;
  let text = raw.toLowerCase().trim().replace(/[!?.,]+$/, "").replace(/\s+/g," ")
    .replace(/^(?:(?:can|could|would|will) you )?(?:please )?/,"")
    .replace(/(?:,? please| for me)$/,"")
    .replace(/^(?:open|launch) (?:the )?(?:gnome )?calculator(?:,? (?:and then|and|then) |, )/,"")
    .replace(/^(?:in|on|using) (?:the )?(?:gnome )?calculator,? /,"")
    .replace(/,? (?:strictly |only )?(?:in|on|using|with) (?:the )?(?:gnome )?calculator(?: app)?(?: only)?$/,"");
  const asked = /^(?:calculate|compute|solve|what is|what's) /.test(text);
  text = text.replace(/^(?:calculate|compute|solve|what is|what's) /,"")
    .replace(/×/g,"*").replace(/÷/g,"/").replace(/−/g,"-")
    .replace(/\b(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[ -](?:one|two|three|four|five|six|seven|eight|nine))?\b/g, word=>{
      const [t,u]=word.split(/[ -]/);
      return String((tens.indexOf(t)+2)*10+(u?numbers.indexOf(u):0));
    }).replace(/\b[a-z]+\b/g,w=>numbers.includes(w)?String(numbers.indexOf(w)):w)
    .replace(/\bnegative /g,"-");
  const num = "(-?\\d{1,12}(?:\\.\\d{1,9})?)";
  const verb = new RegExp("^(add|subtract|multiply|divide) "+num+" (and|to|from|by|with) "+num+"$").exec(text);
  if (verb) {
    const [,op,a,join,b]=verb;
    const joins = {add:["and","to"],subtract:["from","and"],multiply:["by","and","with"],divide:["by"]};
    if (!joins[op].includes(join)) return invalid;
    return {equation: join==="from" ? b+"-"+a : a+operators[op]+b};
  }
  const expr = new RegExp("^"+num+" *(plus|minus|times|multiplied by|divided by|[+*/x-]) *"+num+"$").exec(text);
  if (expr) return {equation:expr[1]+operators[expr[2]]+expr[3]};
  if (/^(?:add|subtract|multiply|divide) -?\d/.test(text) ||
      (asked && /^-?\d/.test(text)) ||
      (/\bcalculator\b/i.test(raw) && /^(?:add|subtract|multiply|divide|[-0-9])/.test(text))) return invalid;
  return null;
}

async function run(request, signal) {
  if (request.error) throw Error(request.error);
  const {equation} = request;
  if (!/^-?\d{1,12}(?:\.\d{1,9})?[+*/-]-?\d{1,12}(?:\.\d{1,9})?$/.test(equation))
    throw Error(invalid.error);
  const env = desktopEnv();
  // Use Calculator's own engine. Neither process receives free-form speech.
  let answer;
  try {
    const result = await promisify(execFile)(binary, ["--solve="+equation],
      {env:{...env, LC_ALL:"C"},signal,timeout:2000,maxBuffer:4096});
    answer = result.stdout.trim().replace(/−/g,"-");
  } catch (err) {
    if (signal.aborted) throw err;
    throw Error(err.code === "ENOENT" ? "GNOME Calculator is unavailable." :
      /division by zero/i.test(err.stderr) ? "Division by zero is undefined." : "Calculator could not solve this expression.");
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(answer)) throw Error("Calculator returned an unsupported number format.");
  signal.throwIfAborted();
  const summary = equation + " = " + answer;
  await new Promise((resolve,reject)=>{
    const child = spawn(binary, ["--equation="+answer], {env,stdio:"ignore",detached:true});
    child.once("error",()=>reject(Error(summary + " · Could not open the Calculator window.")));
    child.once("spawn",()=>{child.unref();resolve();});
  });
  return summary;
}
module.exports = {parse,run};
