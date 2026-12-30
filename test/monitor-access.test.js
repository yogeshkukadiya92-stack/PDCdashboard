import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { istDay } from "../crm-domain.js";

test("Team permissions control the monitor, private details and reassignment", {timeout:30000}, async t => {
  const password="Synthetic-team-test";
  const dir=mkdtempSync(join(tmpdir(),"pdc-monitor-access-"));
  const server=spawn(process.execPath,["server.js"],{
    cwd:join(import.meta.dirname,".."),
    env:{HOST:"127.0.0.1",PORT:"0",DATA_DIR:dir,ADMIN_EMAIL:"admin@example.com",ADMIN_PASSWORD:password},
  });
  t.after(async()=>{
    if(server.exitCode==null && server.signalCode==null){
      const closed=once(server,"close");
      server.kill();
      await closed;
    }
    rmSync(dir,{recursive:true,force:true});
  });
  const origin=await new Promise((resolve,reject)=>{
    server.once("error",reject);
    server.once("exit",code=>reject(Error("Test server exited with code "+code)));
    server.stdout.on("data",chunk=>{
      const port=String(chunk).match(/PDC server ready on port (\d+)/)?.[1];
      if(port) resolve("http://127.0.0.1:"+port);
    });
  });
  const cookies={};
  async function request(person, path, data, expected=200, method=data?"POST":"GET"){
    const res=await fetch(origin+"/api/"+path,{
      method,headers:{Cookie:cookies[person]||"","Content-Type":"application/json"},
      body:data ? JSON.stringify(data) : undefined,
    });
    const body=res.headers.get("content-type")?.includes("application/json") ? await res.json() : Buffer.from(await res.arrayBuffer());
    assert.equal(res.status,expected,[person,path,res.status,body.error].join(" "));
    if(path==="auth/login") cookies[person]=res.headers.get("set-cookie").split(";")[0];
    return body;
  }
  const signIn=person=>request(person,"auth/login",{email:person+"@example.com",password});
  const add=async (person,role,pages)=>{
    const {id}=await request("admin","users",{name:"Same name",email:person+"@example.com",password,role,pages},201);
    await signIn(person);
    return id;
  };
  await signIn("admin");
  const restricted=await add("restricted","coach",["monitor","monitor-feedback"]);
  const other=await add("other","coach");
  await add("leader","teamleader",["crm"]);
  await add("manager","manager",["monitor"]);
  const date=istDay(new Date());
  const clients=["assigned","unrelated"].map(id=>({
    id,name:"Client "+id,startDate:date,status:"Active",nutritionist:"Same name",serviceAmount:1000,receivedAmount:0,
  }));
  await request("admin","clients",{clients,deleted:[]},200,"PUT");
  const base={clientId:"assigned",date};
  const transfer=(coachId,expectedCoachId,assigned=true)=>({
    coachId,changes:[{clientId:"assigned",expectedCoachId,assigned}],
  });
  await request("admin","coach-assignments",transfer(restricted,""));
  await request("admin","monitor/profile",{...base,consent:true});
  await request("admin","monitor/meal",{...base,slot:"morning",note:"private meal",
    photo:"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRzsAAAAASUVORK5CYII="});
  await request("admin","monitor/weekly",{...base,weight:75,support:4,satisfaction:5,review:"private weekly review",
    energy:4,diet:85,water:2,exercise:20,sleep:4});
  const record=(await request("admin","monitor")).clients.find(c=>c.id===base.clientId);
  const photo="monitor/photo/"+record.days[0].meals.morning.photoId;
  await t.test("Live keeps counters without exposing restricted photos, notes or other coaches",async()=>{
    const snapshot=await request("restricted","monitor");
    assert.deepEqual(snapshot.clients.map(c=>c.id),[base.clientId]);
    assert.deepEqual(snapshot.users.map(u=>u.id),[restricted]);
    const c=snapshot.clients[0];
    assert.equal(c.days[0].meals.morning.hasPhoto,true);
    assert.equal(c.days[0].meals.morning.photoId,undefined);
    assert.equal(c.weeks[0].weight,75);
    assert.equal(c.weeks[0].satisfaction,5);
    assert.doesNotMatch(JSON.stringify(snapshot),/private meal|private weekly|unrelated|password|@example.com/);
    assert.deepEqual((await request("other","monitor")).clients,[]);
    await request("other",photo,undefined,404);
    await request("restricted",photo,undefined,403);
    await request("leader","monitor",undefined,403);
  });
  await t.test("restricted staff can only use granted actions",async()=>{
    const note={...base,slot:"daily",text:"Feedback today"};
    await request("restricted","monitor/feedback",note);
    await request("restricted","monitor/feedback",{...note,clientId:"unrelated"},403);
    await request("restricted","monitor/weekly",{...base,weight:78},403);
    await request("restricted","monitor/meal",{...base,slot:"evening"},403);
    await request("restricted","monitor/followup",base,403);
    await request("restricted","monitor/export",{date,format:"xlsx",period:"daily"},403);
    await request("restricted","monitor/ask",{date,question:"active clients"},403);
    await request("restricted","reminders/device",{action:"status"},403);
    await request("restricted","coach-assignments",transfer(other,restricted),403);
    await request("manager","monitor/settings",{adminAfter:5},403);
    await request("manager","monitor/issue-link",base,403);
    await request("manager","monitor/issue-form-link",base,403);
    assert.doesNotMatch(JSON.stringify(await request("manager","monitor")),/Feedback today/);
  });
  await t.test("changing pages removes existing access and rechecks permitted AI queries",async()=>{
    await request("admin","users/"+restricted,{pages:["monitor","monitor-food","monitor-ai"]},200,"PATCH");
    await request("restricted","monitor",undefined,401);
    await signIn("restricted");
    await request("restricted",photo);
    await request("restricted","monitor/feedback",{...base,slot:"daily",text:"Restricted"},403);
    await request("restricted","monitor/ask",{date,question:"Team performance"},403);
    await request("restricted","monitor/ask",{date,question:"Who lost weight?"},403);
    await request("restricted","monitor/ask",{date,question:"No food photos today"});
    const snapshot=await request("restricted","monitor");
    assert.equal(snapshot.access.food,true);
    assert.equal(snapshot.access.feedback,false);
    assert.doesNotMatch(JSON.stringify(snapshot),/Feedback today/);
  });
  await t.test("assignment changes on held plans revoke the old coach immediately and preserve the hold",async()=>{
    await request("admin","monitor/service",{...base,action:"pause"});
    await request("admin","coach-assignments",transfer(other,restricted));
    await request("admin","coach-assignments",transfer(other,restricted),409);
    assert.deepEqual((await request("restricted","monitor")).clients,[]);
    await request("restricted",photo,undefined,404);
    const c=(await request("other","monitor")).clients[0];
    assert.equal(c.id,base.clientId);
    assert.equal(c.service.state,"paused");
    assert.equal(c.profile.consent,true);
    await request("admin","coach-assignments",transfer(other,other,false));
    assert.deepEqual((await request("other","monitor")).clients,[]);
  });
});
