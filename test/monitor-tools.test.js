import assert from "node:assert/strict";
import {test} from "node:test";
import {DatabaseSync} from "node:sqlite";
import {createReminders} from "../reminder-service.js";
import {answer} from "../monitor-answers.js";
import {buildReport, createMonitorReports} from "../monitor-reports.js";

const date="2026-12-30", weekStart="2026-12-28";
function sample() {
  const rows=["રીયા પટેલ","John Smith","Riya Shah"].map((name,i)=>({
    id:String(i),name,days:[],weeks:[],profile:{coachId:i?"a":"b"},
    inactiveDays:i*5,alerts:[],startDate:weekStart,active:true,status:"Active",
  }));
  rows[0].days=[{date,meals:{morning:{photoId:"1",at:date+"T09:00Z"},afternoon:{at:date+"T13:05Z"}},
    feedback:[{slot:"morning",at:date+"T09:05Z"}]}];
  rows[0].weeks=[
    {date:"2026-12-22",weightDate:"2026-12-22",weekStart:"2026-12-21",weight:75.5},
    {date,weightDate:weekStart,weekStart,completed:true,weight:75,support:4},
  ];
  rows[1].days=[{date,meals:{morning:{at:date+"T09:05Z"}},feedback:[]}];
  rows[2].alerts=[{label:"Morning food missing",dueAt:date+"T11:30Z",type:"morning",level:"coach",owner:"Coach A"}];
  return {clients:rows,settings:{feedbackMode:"daily",adminAfter:3},date,weekStart,
    users:[{id:"a",name:"Coach A"},{id:"b",name:"Coach B"}],followups:[
      {clientId:"1",date:"2026-12-29",missing:["morning","evening"]},
    ]};
}
test("Gujarati, Hindi, English and mixed-language questions return scoped facts",()=>{
  const data=sample();
  for(const [q,intent,n] of [
    ["આજે કયા clientsએ એક પણ ફોટો નથી મોકલ્યો?","photos",2],
    ["છેલ્લા ૭ દિવસથી inactive clients બતાવ.","inactive",1],
    ["કયા coachના સૌથી વધારે feedback pending છે?","ranking",1],
    ["આ અઠવાડિયે કોનું weight update નથી આવ્યું?","weight",2],
    ["આજે મારે personally કોને call કરવો જોઈએ?","priority",2],
    ["મને આખી ટીમનો આજનો report આપ.","team",2],
    ["आज किसने फोटो नहीं भेजી","photos",2],
    ["સાપ્તાહિક ફોર્મ બાકી","form",2],
    ["Who sent photos today?","photos",1],
    ["કોના ફોટા બાકી છે","photos",2],
    ["which clients are missing dinner?","meals",3],
    ["clients with pending feedback","feedback",2],
    ["aaje kone photo nathi moklyo","photos",2],
    ["what is the weather","unknown",0],
  ]) {
    const result=answer(data,q);
    assert.equal(result.intent,intent,q);
    assert.equal(result.items.length,n,q);
  }
  const progress=answer(data,"રીયા પટેલનો છેલ્લા 30 દિવસનો progress બતાવ.");
  assert.match(progress.note,/-0.5 kg change/);
  assert.equal(progress.items.at(-1).name,weekStart);
  assert.equal(answer(data,"Riya Shah progress").items[0].clientId,"2");
  data.clients.push({...data.clients[2],id:"other"});
  assert.equal(answer(data,"Riya Shah progress").items.length,0);
  assert.equal(answer(data,"Progress last 30 days","2").items[0].clientId,"2");
});
test("reports keep manual entries distinct from photos and use the selected feedback mode",()=>{
  const data=sample();
  const result=period=>buildReport(data,period).sections;
  assert.deepEqual(result("daily")[0].values[0],[3,"3/9",1,2,"1/3","0/3",1,1,1,2]);
  assert.deepEqual(result("weekly")[0].values[0],[3,"3/27",1,2,"1/9","0/9",1,1,1,2]);
  data.settings.feedbackMode="meal";
  const weekly=result("weekly");
  assert.equal(weekly[0].values[0][4],"1/3");
  assert.equal(weekly[2].values.find(r=>r[0]==="Coach B")[6],"5 min");
  assert.deepEqual(weekly.at(-1).values[0],["John Smith","Coach A","2026-12-29","morning, evening"]);
});
test("weekly review exports active clients, comparable weights and explicit satisfaction ratings",()=>{
  const data=sample();
  const [first,second,third]=data.clients;
  first.startDate="2026-12-21";
  first.weeks[1].satisfaction=3;
  second.weeks=[{weekStart,date,weight:70,completed:true,support:5}];
  data.clients.push({...third,id:"paused",name:"Paused client",active:false,profile:{paused:true}});
  const {sections,cards}=buildReport(data,"weekly");
  assert.deepEqual(cards,{date,active:3,meals:[2,1,0],foodPercent:33,reducedKg:0.5,averageReduction:0.5,
    rating:3,satisfactionPercent:60,counts:{reduced:1,unchanged:0,increased:0,baseline:1,missingWeight:1,
      received:2,pending:1,unrated:1,review:1}});
  const rows=title=>sections.find(s=>s.title===title).values;
  assert.deepEqual(rows("Daily food updates"),[[date,3,"2/3","1/3","0/3","3/9","33%"]]);
  assert.deepEqual(rows("Client weight progress"),[[0.5,0.5,1,0,0,1,1]]);
  assert.deepEqual(rows("Weekly client satisfaction"),[["60%","3.0/5","2/3",1,1,1,1]]);
  assert.deepEqual(rows("Weekly check-ins"),[
    [first.name,"Coach B",75.5,75,-0.5,"Reduced","Received",3,"Yes"],
    [second.name,"Coach A","-",70,"-","No prior weight","Received","Unrated","-"],
    [third.name,"Coach A","-","-","-","Missing weight","Pending","-","-"],
  ]);
  const daily=buildReport(data,"daily");
  assert.equal(daily.cards,undefined);
  assert.ok(!daily.sections.some(s=>s.sheet||s.title==="Weekly check-ins"));
});
async function exported(format,clientIds) {
  const route=createMonitorReports({
    db:{prepare:()=>({get:()=>true})},monitoring:{snapshot:sample},body:req=>req.input,
    audit:()=>{},fail:message=>assert.fail(message),
  });
  const input={date,format,period:"weekly",clientIds};
  let bytes;
  await route({method:"POST",input},new URL("http://localhost/api/monitor/export"),{id:"a",role:"coach"},null,
    {writeHead:status=>assert.equal(status,200),end:value=>{bytes=value;}});
  return bytes;
}
test("weekly PDF includes a summary page with no clients or only an unrated first weigh-in",async()=>{
  for(const ids of [[],["0"]]) {
    const pdf=await exported("pdf",ids);
    assert.equal(pdf.subarray(0,5).toString(),"%PDF-");
    assert.ok(pdf.toString("latin1").match(/\/Type \/Page\b/g).length>=2);
  }
});
test("weekly spreadsheet opens on the review and restricts it to the exported client selection",async()=>{
  const {default:ExcelJS}=await import("exceljs");
  const book=new ExcelJS.Workbook();
  await book.xlsx.load(await exported("xlsx",["1"]));
  const review=book.worksheets[0];
  assert.equal(review.name,"Weekly review");
  assert.deepEqual(review.getRow(6).values.slice(1),[date,1,"1/1","0/1","0/1","1/3","33%"]);
  assert.deepEqual(review.getRow(9).values.slice(1),["-","-",0,0,0,1,0]);
  assert.deepEqual(review.getRow(12).values.slice(1),["-","-","0/1",1,0,0,0]);
  const detail=book.getWorksheet("Weekly check-ins");
  assert.equal(detail.rowCount,5);
  assert.equal(detail.getCell("A5").value,"John Smith");
  assert.doesNotMatch(JSON.stringify(book.worksheets.map(s=>s.getSheetValues())),/રીયા પટેલ|Riya Shah/);
});
test("opt-in notifications are generic, deduplicated, scoped to each owner, and revoked with the link",async t=>{
  const db=new DatabaseSync(":memory:");
  t.after(()=>db.close());
  db.exec("CREATE TABLE users(id TEXT,role TEXT,active INTEGER); INSERT INTO users VALUES('staff','coach',1),('other','coach',1),('admin','admin',1);");
  const events=[];
  let valid=true;
  const service=createReminders({db,body:req=>req.input,fail:(m,status=400)=>{throw Object.assign(new Error(m),{status})},
    audit:()=>{},send:async(sub,payload)=>{events.push([sub.endpoint.split("/").at(-1),JSON.parse(payload)]);}});
  service.start({portalClientId:()=>"private-id",activePortal:()=>valid});
  const url=new URL("http://localhost/api/reminders/device");
  const sub=id=>({endpoint:"https://fcm.googleapis.com/test/"+id,keys:{p256dh:"p".repeat(87),auth:"a".repeat(22)}});
  async function call(id,action,subscription=sub(id)) {
    const req={method:"POST",headers:id==="portal"?{authorization:"Bearer fake"}:{},input:{action,subscription}};
    const user={id,role:id==="admin"?"admin":id==="finance"?"finance":"coach"};
    let result;
    await service.route(req,url,user,data=>{result=data;});
    return result;
  }
  assert.equal((await call("staff","status")).enabled,false);
  await assert.rejects(call("finance","on"),{status:403});
  await assert.rejects(call("staff","on",{...sub("staff"),endpoint:"https://example.org/notify"}),{status:400});
  const item={id:"private-id:1:morning",type:"morning",ownerId:"staff",clientId:"private-id",label:"Private client name"};
  const alerts=[item,{...item,id:"private-id:1:inactive",type:"inactive",level:"admin",ownerId:""}];
  await service.schedule(alerts);
  assert.deepEqual(events,[]);
  for(const id of ["staff","other","admin","portal"]) await call(id,"on");
  assert.equal((await call("staff","status")).enabled,true);
  await service.schedule(alerts);
  assert.deepEqual(events.map(([id])=>id).sort(),["admin","portal","staff"]);
  assert.doesNotMatch(JSON.stringify(events),/Private client name|private-id|morning|inactive|Bearer/);
  db.exec("UPDATE push_devices SET last_try=0");
  await service.schedule(alerts);
  assert.equal(events.length,3);
  await call("staff","off");
  await service.schedule([{...item,id:"private-id:1:feedback",type:"feedback"}]);
  assert.equal(events.length,3);
  valid=false;
  await service.schedule([{...item,id:"private-id:1:evening"}]);
  assert.equal(events.length,3);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM push_devices WHERE portal IS NOT NULL").get().n,0);
});
