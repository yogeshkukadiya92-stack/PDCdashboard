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
