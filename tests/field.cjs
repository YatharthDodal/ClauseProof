// New, synthetic buyer scenarios. Run with node tests/field.cjs
const {review, compareDeal, handoff, preview, createAgent} = require("../docs/agent.js");
const {demo} = require("../docs/config.js");
const scenarios = require("./scenarios.json");
const assert = require("node:assert/strict");
let pass=0;
function check(name, fn) {
  try {fn(); pass++;}
  catch(e) {console.error(name, e.message); process.exitCode=1;}
}
const expected = [
  f=>f("PAY",45,"met") && !f("PAY",10),
  (f,r)=>f("PAY",30,"met") && compareDeal(r,45).state==="unclear",
  f=>f("PAY",null,"unknown").question.includes("Order Form 4"),
  f=>f("PAY",45,"met") && !f("PAY",7),
  f=>f("TERM",5,"deviation").actor==="vendor" && f("TERM",60,"met").actor==="buyer",
  f=>!f("TERM",10) && f("TERM",null,"unknown"),
  f=>f("RENEW",45,"met") && f("RENEW",null,"deviation").subcheck==="penalty",
  f=>f("RENEW",null,"met").subcheck==="applicability",
  f=>f("CAP",12,"unknown") && !f("PAY",12),
  f=>f("CAP",6,"unknown").reason.includes("uncapped exception"),
  f=>f("DATA",null,"met") && f("DATA",null,"unknown").subcheck==="use",
  f=>f("INDEM",null,"deviation").issue==="Customer only",
  f=>f("LAW",null,"deviation").action==="review",
  f=>f("PAY",null,"unknown").action==="review" || f("PAY",14,"deviation"),
  f=>f("PAY",60,"met").action==="none",
  f=>f("RENEW",null,"unknown").question.includes("Schedule B"),
  f=>f("OTHER") && f("DATA",null,"unknown"),
  f=>f("OTHER") && !f("PAY",15),
  f=>f("OTHER") && !f("CAP",10),
  f=>f("OTHER") && f("LAW",null,"unknown"),
  f=>f("RENEW",28,"deviation"),
  f=>f("CAP",null,"unknown"),
  f=>f("TERM",14,"deviation").action==="review",
  f=>f("LAW",null,"deviation")
];
assert.equal(scenarios.length,expected.length);
scenarios.forEach(({title,text},i)=>check(title,()=>{
  const run=review(text);
  const find=(rule,v,s)=>run.findings.find(x=>x.rule===rule&&(v===undefined||v===x.value)&&(!s||s===x.status));
  assert.ok(expected[i](find,run),title);
  for (const f of run.findings) if (f.quote) assert.equal(run.source.slice(f.start,f.end),f.quote);
}));
const due=d=>review("Customer shall pay invoices within "+d+" days of receipt.");
check("additional fee after free exit",()=>assert.equal(review("This agreement automatically renews with 30 days notice without penalty but a cancellation fee applies.").findings.find(f=>f.subcheck==="penalty").action,"review"));
check("Net plus early payment",()=>assert.equal(review("Payment terms are Net 45, less 2% for payment in 10 days.").findings.filter(f=>f.rule==="PAY" && f.action==="escalate").length,0));
check("blank note",()=>assert.equal(compareDeal(due(30),""),null));
check("bad note",()=>assert.throws(()=>compareDeal(due(30),"45.9"),e=>e.code==="NOTE_INVALID"));
check("agreed mismatch",()=>{const r=due(30),m=compareDeal(r,45);assert.equal(m.delta,-15);assert.ok(m.supplier.includes("45"));assert.doesNotMatch(m.supplier,/policy|minimum|finance|approval|procurement/i);assert.match(handoff(r,[],null,m),/15 days earlier/)});
check("agreement never removes escalation",()=>{const m=compareDeal(due(15),15);assert.equal(m.finance,true);assert.equal(m.supplier,null)});
check("do not shorten favorable terms",()=>assert.equal(compareDeal(due(60),45).supplier,null));
check("business days",()=>assert.equal(compareDeal(due("30 business"),45).state,"unclear"));
check("no unique period",()=>assert.equal(compareDeal(review("Payment is due within 10 days of receipt. Invoices are payable within 45 days of receipt."),45).state,"unclear"));
check("disabled routing",()=>assert.equal(compareDeal(createAgent({examples:[]}).review(due(30).source),45).state,"unclear"));
check("unaffected by termination preview",()=>{const r=review(demo); assert.deepEqual(compareDeal(r,45),compareDeal(preview(r,"term-notice"),45))});
console.log(pass+" of "+(expected.length+11)+" additional checks passed");
