import test from "node:test";
import assert from "node:assert/strict";
import {lpDataset} from "../cfl-lp.js";

test("LP only, matched calls only and no double counting",()=>{
  const leads=[[" lp "],["LP","Other"],["LP2"],[],null,"LP",["BJS"]].map((tags,i)=>({id:String(i),tags,notes:"private"}));
  const calls=leads.map(({id})=>({id,leadId:id,startedAt:"2026-12-30T12:00:00Z",duration:60,connected:true}));
  const result=lpDataset({leads,calls:[...calls,calls[0],{...calls[0],id:"x",connected:false}],available:true});
  assert.deepEqual(result.leads.map(l=>l.id),["0"]);
  assert.equal("notes" in result.leads[0],false);
  assert.deepEqual(result.calls.map(c=>c.duration),[60,0]);
  assert.equal(lpDataset({leads,calls,available:false}).calls,null);
});

test("CFL view distinguishes a reused local call ID but event retries count once",()=>{
  const leads=[{id:"a",tags:["LP"]}];
  const calls=["2026-01-01T00:00:00Z","2026-01-01T00:00:47Z"].map((startedAt,i)=>({
    id:JSON.stringify(["local",startedAt]),leadId:"a",event:"event-"+i,actorId:"rep",startedAt,
    duration: i ? 0 : 81,connected: !i
  }));
  const result=lpDataset({leads,calls:[...calls,{...calls[0],id:"retry"}],available:true});
  assert.equal(result.calls.length,2);
  assert.equal(result.calls.reduce((sum,c)=>sum+c.duration,0),81);
});

test("LP workshops retain distinct leads, grouped origins and call attribution",async()=>{
  const {lpReports}=await import("../cfl-lp.js");
  const {analyticsReport}=await import("../crm-domain.js");
  const a={id:"a",name:"Alpha"}, b={id:"b",name:"Beta"};
  const leads=[[a],[b],[a,b],[b,a],[]].map((workshops,i)=>({id:String(i),tags:["LP"],workshops,owner:"Rep",createdAt:"2026-01-01T12:00:00Z"}));
  const calls=leads.map(l=>({id:l.id,actor:l.owner,leadId:l.id,startedAt:l.createdAt,connected:true}));
  const d=lpReports(lpDataset({leads,calls,available:true}));
  const report=analyticsReport(d.users,d.leads,d.calls,[],d.services,{});
  assert.equal(report.byService.reduce((n,s)=>n+s.leads,0),5);
  assert.equal(report.byService.reduce((n,s)=>n+s.attempts,0),5);
  assert.equal(report.byService.find(s=>s.name==="Alpha").attempts,1);
  assert.equal(d.leads[2].serviceId,d.leads[3].serviceId);
  assert.match(d.leads[4].service,/unavailable/);
});

test("CallFlow queues use 4 hours, distinct reminders and three IST retry days",async()=>{
  const {lpReports}=await import("../cfl-lp.js");
  const {salesSummary}=await import("../sales-summary.js");
  const now="2027-01-03T10:00:00Z";
  const leads=["06:00","06:01"].map((time,i)=>({id:String(i),tags:["LP"],phone:"99"+i,
    createdAt:"2027-01-03T"+time+":00Z",reminders:[now,now,"2027-01-05T00:00:00Z"]}));
  leads[0].createdAt="2027-01-01T00:00:00Z";
  leads.push({...leads[1],id:"2",phone:"992",createdAt:"2027-01-03T06:00:00Z"});
  const calls=[{id:"a",leadId:"0",startedAt:"2027-01-01T09:00:00Z",outcome:"NO_ANSWER"}];
  const report=()=>salesSummary(lpReports(lpDataset({leads,calls,available:true})),{now});
  assert.deepEqual(report().groups.dueLeads,["0","2"]);
  assert.deepEqual(report().groups.freshLeads,["1"]);
  assert.equal(report().totalLeads,3);
  assert.equal(report().dueReminders,3);
  assert.equal(report().scheduledReminders,3);
  assert.equal(report().ringing,1);
  calls.push({...calls[0],id:"b",startedAt:now});
  assert.equal(report().ringing,0);
  calls[1].connected=true;
  assert.equal(report().dueReminders,2);
  delete leads[0].reminders;
  assert.equal(report().dueReminders,null);
});

test("a later device disposition clears a retry without counting a new call",async()=>{
  const {lpReports}=await import("../cfl-lp.js");
  const leads=[{id:"a",tags:["LP"],retryResetAt:Date.parse("2027-01-01T10:00Z")}];
  const calls=[{id:"1",leadId:"a",outcome:"NOT_CONNECTED",startedAt:"2027-01-01T09:00Z"}];
  const report=()=>lpReports(lpDataset({leads,calls,available:true}));
  assert.equal(report().leads[0].ringing,undefined);
  assert.equal(report().calls.length,1);
  calls.push({...calls[0],id:"2",startedAt:"2027-01-01T11:00Z"});
  assert.equal(report().leads[0].ringing.first,Date.parse(calls[1].startedAt));
});
