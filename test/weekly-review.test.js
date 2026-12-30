import assert from "node:assert/strict";
import {test} from "node:test";
import {monitoringRows, totals, weeklyReview, weightSummary, weeklyFeedback} from "../monitor-metrics.js";

const date = "2026-12-30", weekStart = "2026-12-28", prior = "2026-12-21";
function client(id, current = {}, extra = {}) {
  return {id,active:true,startDate:prior,profile:{},days:[],
    weeks:[{weekStart:prior,weight:80},{weekStart,...current}],...extra};
}
function report(clients) {
  const data = {date,weekStart,clients,users:[],settings:{feedbackMode:"daily"}};
  return weeklyReview(monitoringRows(data),data);
}

test("resuming does not add daily feedback or meal expectations for held days",()=>{
  const clients=[client("resumed", {}, { status:"Active",
    servicePeriods:[{from:"2026-12-26",to:"2026-12-29",state:"stopped"}],
  })];
  const data={date,weekStart,clients,users:[],settings:{feedbackMode:"daily"}};
  const dates=["2026-12-25","2026-12-26","2026-12-27",weekStart,"2026-12-29",date];
  const summary=totals(monitoringRows(data), dates, data);
  assert.equal(summary.days,3);
  assert.equal(summary.expected,3);
});

test("starting and last weights respect the selected day, plan and explicit profile value",()=>{
  const c = client("history",{}, {profile:{startWeight:85},weeks:[
    {weekStart:"2026-12-14",weight:90},
    {weekStart,weightDate:"2026-12-31",weight:77},
    {weekStart:prior,weightDate:"2026-12-22",weight:79.2},
  ]});
  const last = {weight:79.2,date:"2026-12-22"};
  assert.deepEqual(weightSummary(c,date),{start:85,inferred:false,latest:last});
  c.profile.startWeight = null;
  assert.deepEqual(weightSummary(c,date),{start:79.2,inferred:true,latest:last});
  assert.deepEqual(weightSummary(c,"2026-12-31"),{
    start:79.2,inferred:true,latest:{weight:77,date:"2026-12-31"},
  });
  assert.deepEqual(weightSummary(c,prior),{start:null,inferred:false,latest:null});
});

test("stars only use valid overall satisfaction on a received form for the selected week",()=>{
  const read = fields => weeklyFeedback({weekStart,support:5,completed:true,...fields},prior,{weekStart,date});
  assert.deepEqual(read({satisfaction:4}),{completed:true,rating:4});
  assert.deepEqual(read({satisfaction:2,completed:false}),{completed:false,rating:null});
  for (const formDate of [prior,"2026-12-31"])
    assert.deepEqual(read({formDate,satisfaction:3}),{completed:false,rating:null});
  for (const satisfaction of [null,undefined,0,2.5,6])
    assert.deepEqual(read({satisfaction}),{completed:true,rating:null});
});

test("the reference report counts daily meals and weekly results per active client",()=>{
  const clients = Array.from({length:40},(_,i)=>{
    const meals = {};
    if (i < 36) meals.morning = {photoId:"photo"};
    if (i < 34) meals.afternoon = {at:date+"T13:05Z"};
    if (i < 32) meals.evening = {photoId:"photo"};
    return client(i,{
      weight:i < 25 ? 79.1 : i < 33 ? 80 : i < 37 ? 81 : null,
      completed:i < 36, satisfaction:i < 25 ? 5 : i < 33 ? 4 : 3,
    },{days:[{date,meals,feedback:[]}]});
  });
  const r = report(clients);
  assert.equal(r.active,40);
  assert.deepEqual(r.meals,[36,34,32]);
  assert.equal(r.foodPercent,85);
  assert.equal(r.reducedKg,22.5);
  assert.equal(r.averageReduction,0.9);
  assert.equal(r.rating,4.6);
  assert.equal(r.satisfactionPercent,92);
  assert.deepEqual(Object.fromEntries(Object.entries(r.groups).map(([k,v])=>[k,v.length])), {
    reduced:25, unchanged:8, increased:4, missingWeight:3, baseline:0,
    received:36, pending:4, review:3, unrated:0,
  });
  assert.deepEqual(r.groups.review,[33,34,35]);
});

test("no clients or only paused and inactive clients have no rates or averages",()=>{
  const empty = report([]);
  assert.deepEqual(report([
    client("paused",{completed:true,satisfaction:5,weight:74},{profile:{paused:true}}),
    client("inactive",{weight:75},{active:false}),
  ]),empty);
  assert.equal(empty.active,0);
  assert.deepEqual(empty.meals,[0,0,0]);
  assert.equal(empty.foodPercent,null);
  assert.equal(empty.reducedKg,null);
  assert.equal(empty.averageReduction,null);
  assert.equal(empty.rating,null);
  assert.equal(empty.satisfactionPercent,null);
  assert.deepEqual(empty.clients,[]);
  for (const ids of Object.values(empty.groups)) assert.deepEqual(ids,[]);
});

test("only the previous calendar week within the plan is a valid comparison",()=>{
  const r = report([
    client("gap",{}, {startDate:"2026-12-01",weeks:[{weekStart:"2026-12-14",weight:81},{weekStart,weight:79}]}),
    client("renewed",{weight:78},{startDate:"2026-12-22"}),
    client("missing",{}, {weeks:[]}),
    client("gain",{weight:80.15}),
    client("steady",{weight:80}),
    client("loss",{weight:79.86}),
    client("loss2",{weight:79.89}),
  ]);
  assert.deepEqual(r.groups.baseline,["gap","renewed"]);
  assert.deepEqual(r.groups.missingWeight,["missing"]);
  assert.deepEqual(r.groups.increased,["gain"]);
  assert.deepEqual(r.groups.unchanged,["steady"]);
  assert.deepEqual(r.groups.reduced,["loss","loss2"]);
  assert.deepEqual(r.clients.map(c=>c.change),[null,null,null,0.15,0,-0.14,-0.11]);
  assert.equal(r.reducedKg,0.25);
  assert.equal(r.averageReduction,0.13);
  assert.equal(r.foodPercent,0);
  assert.equal(r.rating,null);
  assert.equal(r.satisfactionPercent,null);
});

test("measurement and submission dates are evaluated separately as of the selected day",()=>{
  const later = "2026-12-31";
  const r = report([
    client("formLater",{date:later,weightDate:weekStart,weight:79,formDate:later,completed:true,satisfaction:2}),
    client("weightLater",{date:later,weightDate:later,weight:79,formDate:date,completed:true,satisfaction:3}),
    client("prePlan",{weight:79,completed:true,satisfaction:4},{startDate:date}),
  ]);
  assert.deepEqual(r.clients,[
    {id:"formLater",previousWeight:80,weight:79,change:-1,status:"reduced",rating:null,completed:false},
    {id:"weightLater",previousWeight:80,weight:null,change:null,status:"missingWeight",rating:3,completed:true},
    {id:"prePlan",previousWeight:null,weight:null,change:null,status:"missingWeight",rating:null,completed:false},
  ]);
  assert.deepEqual(r.groups.pending,["formLater","prePlan"]);
  assert.deepEqual(r.groups.review,["weightLater"]);
});

test("only completed satisfaction scores count and the percentage uses the unrounded mean",()=>{
  const r = report([
    client("low",{completed:true,satisfaction:1}),
    client("mid",{completed:true,satisfaction:3}),
    client("high",{completed:true,satisfaction:4}),
    client("legacy",{completed:true,support:5}),
    client("invalid",{completed:true,satisfaction:6}),
    client("draft",{completed:false,satisfaction:2}),
  ]);
  assert.deepEqual(r.groups.received,["low","mid","high","legacy","invalid"]);
  assert.deepEqual(r.groups.review,["low","mid"]);
  assert.deepEqual(r.groups.pending,["draft"]);
  assert.deepEqual(r.groups.unrated,["legacy","invalid"]);
  assert.equal(r.rating,2.7);
  assert.equal(r.satisfactionPercent,53);
  assert.equal(report([client("legacy",{completed:true,support:4})]).rating,null);
});
