import {test} from "node:test";
import assert from "node:assert/strict";
import {answer} from "../monitor-answers.js";

const date="2026-12-30", weekStart="2026-12-28";
const client=(name,weight,satisfaction,extra={})=>({
  id:name,name,active:true,status:"Active",profile:{},startDate:"2026-12-21",
  alerts:[],days:[],weeks:[
    {weekStart:"2026-12-21",date:"2026-12-21",weight:75},
    {weekStart,date,weight,completed:satisfaction!==undefined,satisfaction,support:5},
  ],...extra,
});
const data={date,weekStart,users:[],settings:{feedbackMode:"daily"},clients:[
  client("Neha",74.15,3,{days:[{date,meals:{morning:{at:date+"T08:30Z"}},feedback:[]}]}),
  client("Raj",76,5),client("Asha",73,null,{startDate:weekStart}),
  client("Mani",null),client("Paused",70,1,{active:false,profile:{paused:true}}),
]};
const linked=r=>r.items.filter(item=>item.clientId).map(item=>item.clientId);
const detail=(r,name)=>r.items.find(i=>i.name===name)?.detail;

test("weekly report, weight progress and satisfaction use the same scoped review",()=>{
  const summary=answer(data,"Weekly report");
  const weights=answer(data,"Weekly weight progress");
  const scores=answer(data,"Weekly client satisfaction");
  assert.equal(summary.title,"4 active clients");
  assert.match(detail(summary,"Meals on "+date),/^8% · 1\/4 morning/);
  assert.equal(detail(summary,"Weight progress"),"0.85 kg lost · 0.85 kg per losing client");
  assert.equal(detail(weights,"Weight progress"),detail(summary,"Weight progress"));
  assert.match(detail(weights,"Weight updates"),/1 reduced · 0 unchanged · 1 increased · 1 missing · 1 without prior weight/);
  assert.match(detail(weights,"Asha"),/No prior weight/);
  assert.equal(detail(scores,"Client satisfaction"),detail(summary,"Client satisfaction"));
  assert.match(detail(scores,"Client satisfaction"),/80% · 4.0\/5 · 1 for review/);
  assert.equal(detail(scores,"Weekly feedback"),"3/4 received · 1 pending · 1 unrated");
  assert.deepEqual(linked(scores),["Neha"]);
  assert.deepEqual(linked(weights),["Neha","Raj","Asha","Mani"]);
  assert.deepEqual(linked(answer(data,"Who lost weight?")),["Neha"]);
  assert.deepEqual(linked(answer(data,"Who gained weight?")),["Raj"]);
});

test("weekly answers respect client selection, legacy forms and multilingual questions",()=>{
  for(const q of ["Low rated clients","કોનું રેટિંગ ઓછું છે","कम रेटिंग किसने दी"]) {
    assert.deepEqual(linked(answer(data,q)),["Neha"],q);
  }
  for(const q of ["વજનનો સાપ્તાહિક રિપોર્ટ","साप्ताहिक वजन रिपोर्ट"]) {
    assert.deepEqual(linked(answer(data,q,"Raj")),["Raj"],q);
  }
  for(const q of ["Weekly summary","આ અઠવાડિયાનો રિપોર્ટ","साप्ताहिक रिपोर्ट"]) {
    const r=answer(data,q,"Asha");
    assert.equal(detail(r,"Weight progress"),"No comparable weights");
    assert.match(detail(r,"Client satisfaction"),/^No ratings yet/);
    assert.equal(detail(r,"Weekly feedback"),"1/1 received · 0 pending · 1 unrated");
  }
  assert.match(detail(answer(data,"Neha satisfaction"),"Client satisfaction"),/^60%/);
  assert.deepEqual(answer(data,"Weekly client satisfaction","Paused").items,[]);
  assert.deepEqual(answer(data,"Weekly weight progress","unavailable").items,[]);
});

test("the word client in a report title does not select a single client by name",()=>{
  const sample={...data,clients:[...data.clients, client("QA PDC Client",76)]};
  const report=answer(sample,"Weekly client satisfaction");
  assert.deepEqual(linked(report),["Neha"]);
  assert.equal(detail(report,"Weekly feedback"),"3/5 received · 2 pending · 1 unrated");
  assert.deepEqual(linked(answer(sample,"QA PDC Client weekly weight progress")),["QA PDC Client"]);
});

test("pending, history, and daily summary keep their dedicated responses",()=>{
  assert.deepEqual(linked(answer(data,"Weekly weight pending")),["Mani"]);
  assert.deepEqual(linked(answer(data,"Weekly feedback pending")),["Mani"]);
  assert.match(answer(data,"Neha weight history").title,/30 days/);
  assert.equal(detail(answer(data,"Daily report"),"This week"),"3 weights · 3 forms");
});
