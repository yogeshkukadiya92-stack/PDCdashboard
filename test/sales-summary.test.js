import test from "node:test";
import assert from "node:assert/strict";
import { salesMonthRange, salesSummary } from "../sales-summary.js";
import { createSalesDemo } from "./sales-demo.js";

const today = { from: "2026-12-30", to: "2026-12-30", now: new Date("2026-12-30T12:00:00+05:30") };
const start = "2026-12-29T18:30:00Z", end = "2026-12-30T18:29:59.999Z";
const before = "2026-12-29T18:29:59.999Z", after = "2026-12-30T18:30:00Z";
const lead = (id, stage, extra) => ({ id, stage, assignedTo: "seller", serviceId: "pdc", createdAt: start, ...extra });
const call = (leadId, outcome, durationSeconds, createdAt = start) =>
  ({ leadId, outcome, durationSeconds, createdAt, actorId: "seller" });
const sale = (leadId, amount, received, confirmedAt = start) =>
  ({ leadId, amount, received, confirmedAt, salespersonId: "seller" });

test("monthly ranges use the IST calendar, including leap days and year rollover", () => {
  const december = new Date("2026-12-31T18:29:59.999Z");
  const january = new Date("2026-12-31T18:30:00.000Z");
  const fullDecember = {from:"2026-12-01",to:"2026-12-31",monthly:true};
  assert.deepEqual(salesMonthRange("",december),fullDecember);
  assert.deepEqual(salesMonthRange(undefined,january),{from:"2027-01-01",to:"2027-01-01",monthly:true});
  assert.deepEqual(salesMonthRange("2026-12",january),fullDecember);
  assert.deepEqual(salesMonthRange("2026-12",today.now),{from:"2026-12-01",to:"2026-12-30",monthly:true});
  assert.equal(salesMonthRange("2024-02",january).to,"2024-02-29");
  assert.equal(salesMonthRange("2025-02",january).to,"2025-02-28");
  for (const value of ["2027-01","2026-13","2026-00","2026-2","2026-01-01","0000-01"," ",null,1234])
    assert.throws(() => salesMonthRange(value,december),RangeError);
});

test("an empty month has no workload, activity, or drilldown rows from other months", () => {
  const r = salesSummary(createSalesDemo(today.now),{...salesMonthRange("2020-05",today.now),now:today.now});
  assert.equal(r.breakdown.status.length,8);
  assert.ok(r.breakdown.status.every(s => s.ids.length === 0));
  assert.ok(Object.values(r.groups).every(ids => ids.length === 0));
  assert.deepEqual(r.breakdown.drilldowns,{people:[],products:[],sources:[]});
  assert.equal(r.completedFollowups,0);
  assert.equal(r.bookedRevenue,0);
});

test("monthly workload follows lead creation while activity keeps its event dates", () => {
  const now = new Date("2027-01-02T12:00:00+05:30");
  const range = {...salesMonthRange("2026-12",now),now};
  const november = "2026-11-30T18:29:59.999Z", first = "2026-11-30T18:30:00Z";
  const last = "2026-12-31T18:29:59.999Z", january = "2026-12-31T18:30:00Z";
  const earlier = {assignedTo:"prior",createdAt:november};
  const state = {
    leads:[
      lead("oldPending","New",{...earlier,followUpAt:first}),
      lead("oldHot","Proposal Sent",{...earlier,followUpAt:first}),
      lead("oldBuyer","Purchased",earlier),
      lead("pending","New",{createdAt:first,followUpAt:january}),
      lead("hot","Proposal Sent"),
      lead("laterBuyer","Purchased",{createdAt:last}),
      lead("next","New",{createdAt:january}),
    ],
    calls:[
      {...call("oldHot","Connected",20,first),actorId:"prior"},
      {...call("oldBuyer","Connected",25,november),actorId:"prior"},
      call("hot","Connected",50,january),
    ],
    completedFollowups:[
      {leadId:"oldHot",actorId:"prior",createdAt:last},
      {leadId:"hot",actorId:"seller",createdAt:january},
    ],
    sales:[
      {...sale("oldBuyer",100,70,last),salespersonId:"prior"},
      sale("laterBuyer",200,200,january),
    ],
  };
  const r = salesSummary(state,range);
  assert.deepEqual(r.groups.newLeads,["pending","hot","laterBuyer"]);
  assert.deepEqual(r.groups.pendingLeads,["pending"]);
  assert.deepEqual(r.groups.contactedLeads,["hot","laterBuyer"]);
  assert.deepEqual(r.groups.highlyInterested,["hot"]);
  assert.deepEqual(r.groups.overdueFollowups,["pending"]);
  assert.deepEqual(r.breakdown.status.flatMap(s => s.ids),r.groups.newLeads);
  assert.deepEqual(r.breakdown.status.find(s => s.key === "fullyPaid").ids,["laterBuyer"]);
  assert.deepEqual(r.groups.totalCalls,["oldHot"]);
  assert.deepEqual(r.groups.completedFollowups,["oldHot"]);
  assert.deepEqual(r.groups.convertedClients,["oldBuyer"]);
  assert.equal(r.bookedRevenue,100);
  const [current,prior] = r.breakdown.drilldowns.people;
  assert.deepEqual(current.groups.overdueFollowups,["pending"]);
  assert.deepEqual(current.groups.contactedLeads,["hot","laterBuyer"]);
  assert.deepEqual(prior.groups.pendingLeads,[]);
  assert.deepEqual(prior.groups.contactedLeads,[]);
  assert.deepEqual(prior.groups.overdueFollowups,[]);
  assert.deepEqual(prior.groups.totalCalls,["oldHot"]);
  assert.deepEqual(prior.groups.completedFollowups,["oldHot"]);
  assert.deepEqual(prior.groups.bookedRevenue,["oldBuyer"]);
  assert.deepEqual(r.breakdown.drilldowns.products[0].groups.leads,r.groups.newLeads);
  assert.deepEqual(r.breakdown.drilldowns.sources[0].groups.pendingPayment,["oldBuyer"]);
  const restricted = salesSummary({...state,user:{id:"seller",role:"salesperson"}},range);
  assert.equal(restricted.totalCalls + restricted.completedFollowups + restricted.convertedClients,0);
  assert.deepEqual(restricted.breakdown.drilldowns.people,[current]);
  const ordinary = salesSummary(state,{...range,monthly:false});
  assert.deepEqual(ordinary.groups.pendingLeads,["oldPending","pending","next"]);
  assert.deepEqual(ordinary.groups.overdueFollowups,["oldPending","oldHot","pending"]);
  assert.deepEqual(ordinary.groups.totalCalls,r.groups.totalCalls);
});

test("an empty CRM retains the eight status rows without inventing activity", () => {
  const { status, people, products, sources } = salesSummary({}).breakdown;
  assert.equal(status.length,8);
  assert.ok(status.every(s => s.ids.length === 0));
  assert.deepEqual([people,products,sources],[[],[],[]]);
});

test("lead status and overdue follow-ups are current, while new leads use IST creation dates", () => {
  const r = salesSummary({
    leads: [
      lead("new", "New", { assignedTo: "", priority: "Hot" }),
      lead("tried", "Contact Attempted", { followUpAt: start, createdAt: end }),
      lead("contacted", "Contact Attempted", { followUpAt: end, createdAt: before }),
      lead("invalid", "Invalid Number", { followUpAt: start, createdAt: before }),
      lead("buyer", "Purchased", { priority: "Hot", followUpAt: start, createdAt: before }),
      lead("interested", "Interested", { createdAt: before }),
      lead("proposal", "Proposal Sent", { createdAt: before }),
      lead("deferred", "Deferred", { priority: "Hot", createdAt: before }),
      lead("lost", "Not Interested", { priority: "Hot", createdAt: before }),
    ],
    calls: [call("tried", "No Answer", 8), call("contacted", "Connected", 30, before)],
  }, today);
  assert.deepEqual(r.groups.pendingLeads, ["new"]);
  assert.deepEqual(r.groups.contactedLeads, ["contacted","buyer","interested","proposal","deferred","lost"]);
  assert.deepEqual(r.groups.highlyInterested, ["proposal"]);
  assert.deepEqual(r.groups.newLeads, ["new","tried"]);
  assert.deepEqual(r.groups.overdueFollowups, ["tried"]);
  assert.equal(r.completedFollowups, null);
  assert.deepEqual(r.groups.completedFollowups, []);
});

test("count individual attempts, connected talk time, and each lead once in a drilldown", () => {
  const r = salesSummary({
    leads: [lead("a","Connected"),lead("b","Contact Attempted")],
    calls: [
      call("a","Connected",150),call("a","Connected",null,end),call("b","No Answer",20),
      call("a","Connected",60,after),call("b","No Answer",null,before),call("hidden","Connected",42),
    ],
  }, today);
  assert.equal(r.totalCalls,3);
  assert.equal(r.connectedCalls,2);
  assert.equal(r.connectionRate,66.7);
  assert.equal(r.talkSeconds,150);
  assert.deepEqual(r.groups.totalCalls,["a","b"]);
  assert.deepEqual(r.groups.connectedCalls,["a"]);
  assert.equal(salesSummary({}).connectionRate,null);
});

test("confirmed purchases count distinct people and cumulative receipts in paise", () => {
  const r = salesSummary({
    leads: [
      lead("pdc","Purchased",{phone:"+91 98765 43210"}),
      lead("event","Purchased",{phone:"09876543210"}),
      lead("unconfirmed","Interested"),
      lead("other","Purchased"),
    ],
    sales: [
      sale("pdc",900.1,900.1),sale("event",100.2,0,end),
      sale("unconfirmed",500,120,""),sale("other",20,10,after),sale("hidden",1000,900),
    ],
  }, today);
  assert.equal(r.convertedClients,1);
  assert.equal(r.bookedRevenue,1000.3);
  assert.equal(r.amountReceived,900.1);
  assert.equal(r.pendingPayment,100.2);
  assert.deepEqual(r.groups.convertedClients,["pdc","event"]);
  assert.deepEqual(r.groups.amountReceived,["pdc"]);
  assert.deepEqual(r.groups.pendingPayment,["event"]);
});

test("attribution follows event ownership and service, visibility follows the logged-in team", () => {
  const state = {
    leads: [lead("a","Connected"),lead("b","New",{assignedTo:""})],
    calls: [
      { ...call("a","Connected",70), actorId:"old", serviceId:"oldService" },
      call("a","No Answer",0),
    ],
    sales: [{ ...sale("a",150,100), salespersonId:"old", serviceId:"oldService" }],
  };
  const historical = salesSummary(state,{...today,owner:"old",service:"oldService"});
  assert.equal(historical.newLeads,0);
  assert.deepEqual(historical.groups.bookedRevenue,["a"]);
  assert.deepEqual(historical.groups.totalCalls,["a"]);
  const drill = historical.breakdown.drilldowns;
  assert.equal(drill.people[0].id,"old");
  assert.deepEqual(drill.people[0].groups.contactedLeads,[]);
  assert.deepEqual(drill.people[0].groups.totalCalls,["a"]);
  assert.deepEqual(drill.people[0].groups.bookedRevenue,["a"]);
  assert.deepEqual(drill.products,[{id:"oldService",groups:{
    leads:[],convertedClients:["a"],amountReceived:["a"],pendingPayment:["a"],
  }}]);
  assert.equal(historical.breakdown.status.flatMap(s => s.ids).length,0);
  assert.equal(historical.breakdown.people[0].bookedRevenue,150);
  assert.equal(historical.breakdown.products[0].leads,0);
  assert.equal(historical.breakdown.sources[0].amountReceived,100);
  assert.deepEqual(salesSummary(state,{owner:"unassigned"}).groups.pendingLeads,["b"]);
  for(const user of [{id:"seller",role:"salesperson"},{id:"manager",role:"teamleader"}]) {
    const r = salesSummary({...state, user, users:[{id:"seller"}]},today);
    assert.equal(r.totalCalls,1);
    assert.equal(r.connectedCalls,0);
    assert.equal(r.bookedRevenue,0);
    assert.equal(r.pendingLeads,0);
    assert.equal(r.contactedLeads,1);
    assert.deepEqual(r.breakdown.status.flatMap(s => s.ids),["a"]);
    assert.equal(r.breakdown.people.length,1);
    assert.equal(r.breakdown.people[0].totalCalls,1);
    assert.equal(r.breakdown.products[0].convertedClients,0);
    assert.equal(r.breakdown.sources[0].leads,1);
  }
});

test("current status splits all leads exactly once, including unapproved purchases", () => {
  const leads = [
    lead("fresh","New",{priority:"Hot"}), lead("tried","Contact Attempted"),
    lead("missed","New",{priority:"Hot"}), lead("invalid","Invalid Number"),
    lead("reached","Contact Attempted"), lead("deferred","Deferred",{priority:"Hot"}),
    lead("warm","Interested"), lead("proposal","Proposal Sent"),
    lead("hot","Connected",{priority:"Hot"}), lead("approval","Interested"),
    lead("partial","Purchased"), lead("settled","Purchased"),
    lead("declined","Not Interested",{priority:"Hot"}),
  ];
  const r = salesSummary({
    leads,
    calls: [call("missed","No Answer",0,before),call("reached","Connected",80,before)],
    sales: [sale("approval",10,10,""),sale("partial",70,15),sale("settled",90,90,before)],
  },today);
  assert.deepEqual(r.breakdown.status,[
    {key:"pending",ids:["fresh"]},
    {key:"notConnected",ids:["tried","missed","invalid"]},
    {key:"decision",ids:["reached","deferred"]},
    {key:"interested",ids:["warm"]},
    {key:"highlyInterested",ids:["proposal","hot"]},
    {key:"paymentPending",ids:["approval","partial"]},
    {key:"fullyPaid",ids:["settled"]},
    {key:"notInterested",ids:["declined"]},
  ]);
  assert.deepEqual(r.breakdown.status.flatMap(s => s.ids).sort(),leads.map(l => l.id).sort());
  assert.deepEqual(r.groups.pendingLeads,["fresh"]);
  assert.deepEqual(r.groups.highlyInterested,["proposal","hot"]);
  assert.equal(r.breakdown.people[0].pendingLeads,r.pendingLeads);
  assert.equal(r.bookedRevenue,70);
  assert.equal(r.pendingPayment,55);
});

test("people reflect current workload, historical call actors and sales owners", () => {
  const r = salesSummary({
    users: [{id:"seller",name:"Jay"}, {id:"old",name:"Anita"}, {id:"other",name:"Other"}],
    leads: [
      lead("open","Contact Attempted",{followUpAt:before}), lead("a","Purchased"),
      lead("b","Purchased"), lead("unassigned","New",{assignedTo:""}),
    ],
    calls: [
      call("open","No Answer",20),
      {...call("a","Connected",35),actorId:"admin",actorName:"Meena"},
      {...call("a","Connected",70,after),actorId:"other"},
      call("b","Connected",30),
    ],
    sales: [sale("a",130.2,20.1),{...sale("b",300,300),salespersonId:"old"}],
  },today);
  const empty = {
    pendingLeads:0, contactedLeads:0, totalCalls:0, talkSeconds:0, completedFollowups:null,
    overdueFollowups:0, convertedClients:0, bookedRevenue:0, amountReceived:0, pendingPayment:0,
  };
  assert.deepEqual(r.breakdown.people,[
    {...empty,name:"Jay",contactedLeads:2,totalCalls:2,talkSeconds:30,
      overdueFollowups:1,convertedClients:1,bookedRevenue:130.2,amountReceived:20.1,pendingPayment:110.1},
    {...empty,name:"Unassigned",pendingLeads:1},
    {...empty,name:"Meena",totalCalls:1,talkSeconds:35},
    {...empty,name:"Anita",convertedClients:1,bookedRevenue:300,amountReceived:300},
  ]);
});

test("products and sources independently group new leads and confirmed purchases in IST", () => {
  const r = salesSummary({
    services: [{id:"pdc",name:"Coaching"},{id:"event",name:"Workshop"}],
    leads: [
      lead("a","Purchased",{phone:"+91 98765 43210",source:"Website",createdAt:before}),
      lead("b","Purchased",{phone:"09876543210",source:"Referral",serviceId:"event",createdAt:end}),
      lead("c","Purchased",{source:"Website",createdAt:after}),
      lead("d","New",{source:"Website"}),
    ],
    sales: [
      {...sale("a",300,200),sourceName:"Referral"},
      sale("b",125,125,end),
      {...sale("c",99,0),sourceName:"Advertisement",serviceId:"course",serviceName:"Course"},
      sale("d",999,0,""),
    ],
  },today);
  assert.deepEqual(r.breakdown.products,[
    {name:"Workshop",leads:1,convertedClients:1,amountReceived:125,pendingPayment:0},
    {name:"Coaching",leads:1,convertedClients:1,amountReceived:200,pendingPayment:100},
    {name:"Course",leads:0,convertedClients:1,amountReceived:0,pendingPayment:99},
  ]);
  assert.deepEqual(r.breakdown.sources,[
    {name:"Referral",leads:1,convertedClients:1,amountReceived:325,pendingPayment:100},
    {name:"Website",leads:1,convertedClients:0,amountReceived:0,pendingPayment:0},
    {name:"Advertisement",leads:0,convertedClients:1,amountReceived:0,pendingPayment:99},
  ]);
  assert.equal(r.breakdown.people[0].convertedClients,2);
  assert.equal(r.convertedClients,2);
  assert.deepEqual(r.breakdown.drilldowns.products,[
    {id:"event",groups:{leads:["b"],convertedClients:["b"],amountReceived:["b"],pendingPayment:[]}},
    {id:"pdc",groups:{leads:["d"],convertedClients:["a"],amountReceived:["a"],pendingPayment:["a"]}},
    {id:"course",groups:{leads:[],convertedClients:["c"],amountReceived:[],pendingPayment:["c"]}},
  ]);
  assert.deepEqual(r.breakdown.drilldowns.sources,[
    {id:"Referral",groups:{leads:["b"],convertedClients:["a","b"],amountReceived:["a","b"],pendingPayment:["a"]}},
    {id:"Website",groups:{leads:["d"],convertedClients:[],amountReceived:[],pendingPayment:[]}},
    {id:"Advertisement",groups:{leads:[],convertedClients:["c"],amountReceived:[],pendingPayment:["c"]}},
  ]);
  assert.deepEqual(r.breakdown.drilldowns.people[0].groups.convertedClients,["a","b","c"]);
  assert.deepEqual(r.breakdown.drilldowns.people[0].groups.completedFollowups,[]);
});

test("each rep's lead contributions preserve repeated calls and completions in the selected period", () => {
  const followup = (leadId,actorId,createdAt) => ({leadId,actorId,createdAt});
  const r = salesSummary({
    users: [{id:"seller",name:"Jay"},{id:"prior",name:"Jay"}],
    leads: [
      lead("a","Purchased"), lead("b","Contact Attempted",{followUpAt:before}),
      lead("c","Connected"), lead("d","New"), lead("e","New",{assignedTo:""}),
    ],
    calls: [
      call("a","Connected",35), call("a","Connected",70,end), call("b","No Answer",30),
      call("c","Connected",0), call("b","Connected",25,after),
      {...call("a","Connected",80),actorId:"prior"},
    ],
    completedFollowups:[
      followup("a","seller",start),followup("a","seller",end),followup("b","seller",before),
      followup("a","prior",start),followup("c","prior",after),
    ],
    sales:[sale("a",100,0)],
  },today);
  const [rep,unassigned,prior] = r.breakdown.drilldowns.people;
  assert.deepEqual([rep.id,unassigned.id,prior.id],["seller","unassigned","prior"]);
  assert.deepEqual(rep.groups,{
    pendingLeads:["d"],contactedLeads:["a","b","c"],overdueFollowups:["b"],
    totalCalls:["a","b","c"],talkSeconds:["a"],completedFollowups:["a"],
    convertedClients:["a"],bookedRevenue:["a"],amountReceived:[],pendingPayment:["a"],
  });
  assert.deepEqual(rep.contributions,{
    totalCalls:new Map([["a",2],["b",1],["c",1]]),
    talkSeconds:new Map([["a",105]]),completedFollowups:new Map([["a",2]]),
  });
  assert.deepEqual(prior.contributions.talkSeconds,new Map([["a",80]]));
  assert.deepEqual(prior.contributions.completedFollowups,new Map([["a",1]]));
  assert.deepEqual(unassigned.groups.pendingLeads,["e"]);
  assert.deepEqual(unassigned.groups.totalCalls,[]);
});

test("lead drilldowns exclude invisible leads, orphaned events and other teams' contributions", () => {
  const state = {
    users:[{id:"seller",name:"Jay"}],
    leads:[lead("visible","Connected"),lead("hidden","Purchased",{assignedTo:"other",source:"Secret"})],
    calls:[
      call("visible","Connected",5), {...call("visible","Connected",25),actorId:"other"},
      call("hidden","Connected",15),call("orphan","Connected",60),
    ],
    completedFollowups:[
      {leadId:"hidden",actorId:"seller",createdAt:start},{leadId:"visible",actorId:"other",createdAt:start},
    ],
    sales:[sale("hidden",500,250),sale("orphan",200,100)],
  };
  for (const user of [{id:"seller",role:"salesperson"},{id:"manager",role:"teamleader"}]) {
    const {people,products,sources} = salesSummary({...state,user},today).breakdown.drilldowns;
    assert.deepEqual(people.map(p => p.id),["seller"]);
    assert.deepEqual(people[0].contributions.talkSeconds,new Map([["visible",5]]));
    assert.deepEqual(people[0].contributions.completedFollowups,new Map());
    assert.deepEqual(sources.map(s => s.id),["Other"]);
    for (const row of [...people,...products,...sources]) {
      assert.ok(Object.values(row.groups).flat().every(id => id === "visible"));
      assert.deepEqual(row.groups.convertedClients,[]);
    }
  }
  const restricted = salesSummary({...state,user:{id:"coach",role:"coach"}},today);
  assert.deepEqual(restricted.breakdown.drilldowns,{people:[],products:[],sources:[]});
});

test("demo table drilldowns align with every displayed value and reconcile with overview groups", () => {
  const report = salesSummary(createSalesDemo(today.now),{now:today.now});
  for (const [type,entries] of Object.entries(report.breakdown.drilldowns)) {
    const rows = report.breakdown[type];
    assert.equal(entries.length,rows.length);
    for (const key of Object.keys(rows[0]).filter(key => key !== "name")) {
      const ids = new Set();
      entries.forEach(({groups,contributions},i) => {
        const value = rows[i][key];
        assert.equal(groups[key].length,new Set(groups[key]).size);
        assert.equal(groups[key].length > 0,value > 0);
        if (contributions?.[key]) {
          const sum = groups[key].reduce((n,id) => n + contributions[key].get(id),0);
          assert.equal(sum,value);
        }
        groups[key].forEach(id => ids.add(id));
      });
      assert.deepEqual(ids,new Set(report.groups[key === "leads" ? "newLeads" : key]));
    }
  }
});

test("Today and Yesterday cross the IST year boundary at midnight", async () => {
  const {dateRange} = await import("../sales-overview.js");
  const midnight = new Date("2026-12-31T18:30:00Z");
  assert.deepEqual(dateRange("today", "", midnight), {from:"2027-01-01", to:"2027-01-01"});
  assert.deepEqual(dateRange("yesterday", "", midnight), {from:"2026-12-31", to:"2026-12-31"});
});
