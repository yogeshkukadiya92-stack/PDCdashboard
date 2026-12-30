import {join} from "node:path";
import {can} from "./access-policy.js";
import {answer} from "./monitor-answers.js";
import {groupsFor, monitoringRows, range, totals, weeklyReview} from "./monitor-metrics.js";

const ratio=(a,b)=>a+"/"+b;
const team=(r)=>[r.name,r.clients,ratio(r.meals,r.days*3),ratio(r.received,r.expected),
  r.expected-r.received,r.expected?Math.round(100*r.received/r.expected)+"%":"-",
  r.response==null?"-":Math.round(r.response)+" min",ratio(r.form,r.clients),
  r.support==null?"-":r.support.toFixed(1)+"/5"];

function reviewSections(rows,data,byId) {
  const {clients,groups,...r}=weeklyReview(rows,data);
  const {active}=r;
  const counts=Object.fromEntries(Object.entries(groups).map(([k,ids])=>[k,ids.length]));
  const percent=n=>n==null?"-":n+"%";
  const received=n=>active?ratio(n,active):"-";
  const summary=(title,keys,values,widths)=>({sheet:"Weekly review",title,keys,values:[values],widths});
  const status={reduced:"Reduced",unchanged:"Unchanged",increased:"Increased",
    missingWeight:"Missing weight",baseline:"No prior weight"};
  const flagged=new Set(groups.review);
  const tables=[
    summary("Daily food updates",
      ["Date","Active clients","Morning","Afternoon","Evening","Total updates","Submission"],
      [data.date,active,...r.meals.map(received),active?ratio(r.meals.reduce((a,b)=>a+b,0),active*3):"-",percent(r.foodPercent)],
      [14,14,14,14,14,15,15]),
    summary("Client weight progress",
      ["Total loss (kg)","Avg. per losing client (kg)","Reduced","Unchanged","Increased","Missing weight","No prior weight"],
      [r.reducedKg??"-",r.averageReduction??"-",counts.reduced,counts.unchanged,counts.increased,counts.missingWeight,counts.baseline],
      [14,19,12,13,12,15,15]),
    summary("Weekly client satisfaction",
      ["Satisfaction","Avg. rating","Forms received","Pending","Rated forms","Unrated forms","Review (1–3/5)"],
      [percent(r.satisfactionPercent),r.rating==null?"-":r.rating.toFixed(1)+"/5",received(counts.received),
        counts.pending,counts.received-counts.unrated,counts.unrated,counts.review],
      [14,14,15,12,14,15,16]),
    {title:"Weekly check-ins",weeklyDetail:true,
      keys:["Client","Coach","Last week (kg)","This week (kg)","Change (kg)","Weight status","Form","Satisfaction /5","Review"],
      values:clients.map(c=>{
        const {c:client,coach}=byId.get(c.id);
        return [client.name,coach,c.previousWeight??"-",c.weight??"-",c.change??"-",status[c.status],
          c.completed?"Received":"Pending",c.rating??(c.completed?"Unrated":"-"),c.rating==null?"-":flagged.has(c.id)?"Yes":"No"];
      }),
      widths:[18,14,11,11,10,12,8,10,6]},
  ];
  return {tables,cards:{...r,date:data.date,counts}};
}

export function buildReport(data,period) {
  const rows=monitoringRows(data);
  const dates=range(period==="weekly"?data.weekStart:data.date,data.date);
  const sum=totals(rows,dates,data);
  const heading=(period==="weekly"?"Weekly":"Daily")+" coaching report";
  const subtitle=dates.length>1?dates[0]+" through "+data.date+" (IST)":data.date+" (IST)";
  const sections=[];
  function section(title,keys,values,widths) {sections.push({title,keys,values,widths});}
  section("Overview",["Clients","Meals","Photos","Manual","Reviews","Complete days","Weights","Forms","Overdue","Inactive"],
    [[sum.clients,ratio(sum.meals,sum.days*3),sum.photos,sum.meals-sum.photos,ratio(sum.received,sum.expected),
      ratio(sum.completed,sum.days),sum.weight,sum.form,rows.filter(r=>r.c.active&&r.c.alerts.length).length,
      rows.filter(r=>r.c.active&&r.c.inactiveDays>=data.settings.adminAfter).length]],
    [10,13,9,9,12,12,9,9,9,9]);
  section("Daily activity",["Date","Clients","Morning","Afternoon","Evening","Feedback","Complete days"],
    dates.map(d=>{const r=totals(rows,[d],data);return [d,r.clients,...r.bySlot,ratio(r.received,r.expected),r.completed];}),
    [16,11,12,12,12,13,15]);
  if (data.access?.team !== false) for (const leader of [false,true]) {
    section(leader?"Team leaders":"Coaches",[leader?"Leader":"Coach","Clients","Meals","Feedback","Pending","Reviewed","Avg. reply","Forms","Support"],
      groupsFor(rows,dates,data,leader).map(team),[23,8,11,11,9,10,10,9,9]);
  }
  const clients=[], overdue=[];
  for (const row of rows) {
    const {c,coach,week}=row;
    const r=totals([row],dates,data);
    if (!r.days) continue;
    clients.push([c.name,coach,r.days,ratio(r.meals,r.days*3),r.photos,ratio(r.received,r.expected),
      week?.weight??"-",week?.completed?"Done":"Open",c.inactiveDays,c.alerts.length]);
    if (data.access?.pending !== false) for (const a of c.alerts) {
      const due=new Date(Date.parse(a.dueAt)+330*60000).toISOString().slice(0,16).replace("T"," ");
      overdue.push([c.name,a.label,a.owner,due,a.level]);
    }
  }
  section("Client detail",["Client","Coach","Days","Meals","Photos","Feedback","Kg","Form","Inactive d","Overdue"],
    clients,[20,17,6,8,8,10,6,7,9,9]);
  if (data.access?.pending !== false)
    section("Overdue on "+data.date,["Client","Task","Assigned to","Due (IST)","Level"],overdue,[22,32,18,17,11]);
  const byId=new Map(rows.map(r=>[r.c.id,r]));
  const weekly=period==="weekly"?reviewSections(rows,data,byId):null;
  if(weekly) sections.push(...weekly.tables);
  if(data.followups?.length) {
    const earlier=data.followups.flatMap(f=>{
      const row=byId.get(f.clientId);
      return row?[[row.c.name,row.coach,f.date,f.missing.join(", ")]]:[];
    });
    if(earlier.length) section("Earlier follow-ups",["Client","Coach","Date","Missing"],earlier,[22,20,16,42]);
  }
  const note="Weekly check-ins through "+data.date+" · Current assignments · Feedback per "+
    (data.settings.feedbackMode==="meal"?"logged meal":"active day")+" · Overdue and inactive counts as of selected date.";
  return {heading,subtitle,note,sections,cards:weekly?.cards};
}

function exportTables(report) {
  // Open with the review, followed by the client rows behind its counts.
  return [...report.sections.filter(s=>s.sheet), ...report.sections.filter(s=>s.weeklyDetail),
    ...report.sections.filter(s=>!s.sheet&&!s.weeklyDetail)];
}

async function excel(report) {
  const {default: ExcelJS}=await import("exceljs");
  const file=new ExcelJS.Workbook();
  file.creator="PDC";
  for(const {sheet:group,title,keys,values,widths} of exportTables(report)) {
    const name=group||title;
    const sheet=file.getWorksheet(name)||file.addWorksheet(name,{views:[{state:"frozen",ySplit:group?3:4}]});
    const top=(label,color,size)=>{
      const row=sheet.addRow([label]);
      sheet.mergeCells(row.number,1,row.number,keys.length);
      row.font={name:"Calibri",size,bold:size>=12,color:{argb:color}};
      row.height=size+12;
    };
    if(!sheet.rowCount) {
      top(report.heading+"   /   "+name,"FF065B4C",16);
      top(report.subtitle,"FF314E45",12);
      top(report.note,"FF506962",10);
      sheet.getRow(3).alignment={wrapText:true};
      sheet.getRow(3).height=34;
    }
    if(group) top(title,"FF065B4C",12);
    const header=sheet.addRow(keys);
    header.font={bold:true,color:{argb:"FFFFFFFF"}};
    header.height=23;
    header.eachCell(cell=>{cell.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF0A6154"}};});
    sheet.columns.forEach((col,i)=>{col.width=Math.max(14,col.width||0,widths[i]*1.5,keys[i].length+3);});
    for (const record of values) {
      const row=sheet.addRow(record);
      row.alignment={vertical:"middle",wrapText:true};
      row.height=Math.max(22,...record.map((v,i)=>Math.ceil(String(v).length/(sheet.getColumn(i+1).width*.86))*17));
      if(row.number%2===0) row.eachCell(c=>{c.fill={type:"pattern",pattern:"solid",fgColor:{argb:"FFECF6F3"}};});
    }
    if(!group) sheet.autoFilter={from:{row:4,column:1},to:{row:4,column:keys.length}};
  }
  return file.xlsx.writeBuffer();
}

// Draw the same review as the dashboard using vector paths and selectable text.
async function drawReview(doc,text,r,left,width) {
  const icons=await import("lucide");
  const {counts,active}=r;
  const ink="#141e1c",muted="#56625e",green="#19a04e",accent="#096b3c";
  const x=left+14,w=width-28,right=x+w;
  const display=(n,unit="")=>n==null?"—":n+unit;
  const received=n=>active?ratio(n,active):"—";
  const endText=(label,end,y,bold=false)=>{
    doc.font(bold?"Helvetica-Bold":"Helvetica").fontSize(11);
    const size=doc.widthOfString(String(label));
    text(label,end-size,y,size+1,11,bold?ink:muted,bold);
  };
  function icon(shapes,y,color,size) {
    doc.save().translate(x,y).scale(size/24).lineWidth(2).lineCap("round").lineJoin("round");
    for(const [tag,a] of shapes) {
      if(tag==="path") doc.path(a.d);
      if(tag==="circle") doc.circle(+a.cx,+a.cy,+a.r);
      if(tag==="line") doc.moveTo(+a.x1,+a.y1).lineTo(+a.x2,+a.y2);
      doc.stroke(color);
    }
    doc.restore();
  }
  function card(y,h,symbol,color,title,note,stats) {
    doc.roundedRect(left,y,width,h,9).lineWidth(0.8).stroke("#d2e2db");
    icon(symbol,y+10,color,16);
    text(title,x+22,y+12,w-210,14,ink,true);
    endText(note,right,y+13);
    const column=(w+16)/stats.length;
    stats.forEach(([label,value,tint],i)=>{
      text(label,x+i*column,y+36,column-16,11,muted);
      text(value,x+i*column,y+52,column-16,19,tint||ink,true);
    });
  }
  function bar(y,parts,total) {
    doc.save().roundedRect(x,y,w,9,4.5).clip().rect(x,y,w,9).fill("#eff2f1");
    let start=x;
    for(const [n,color] of parts) {
      if(!n || !total) continue;
      const span=w*n/total;
      if(parts.length===1) doc.roundedRect(start,y,span,9,4.5);
      else doc.rect(start,y,span,9);
      doc.fill(color);
      start+=span;
    }
    doc.restore();
  }
  const date=new Date(r.date).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
  const foodY=85,weightY=220,satisfactionY=counts.baseline?400:390;
  card(foodY,126,icons.Camera,"#186eb0","01. Daily Food Updates",date,
    ["Morning","Afternoon","Evening"].map((label,i)=>[label,received(r.meals[i])]));
  bar(foodY+81,[[r.foodPercent,green]],100);
  text("Overall food update submission",x,foodY+101,w-90,11,muted);
  endText(display(r.foodPercent,"%"),right,foodY+101,true);

  card(weightY,satisfactionY-weightY-9,icons.Scale,"#077448","02. Client Weight Progress","Compared with last week",[
    ["Total Weight Reduced This Week",display(r.reducedKg," kg"),accent],
    ["Average Reduction per Losing Client",display(r.averageReduction," kg")],
  ]);
  const segments=[
    [counts.reduced,green,"Weight Reduced"],[counts.unchanged,"#94a4ba","Weight Unchanged"],
    [counts.increased,"#d57806","Weight Increased"],[counts.missingWeight,"#cbd5e1","Weight Update Missing"],
  ];
  if(counts.baseline) segments.push([counts.baseline,"#7970b4","No Prior Week Weight"]);
  bar(weightY+81,segments,active);
  segments.forEach(([n,color,label],i)=>{
    const start=x+(i%2)*(w+16)/2;
    const y=weightY+102+Math.floor(i/2)*(counts.baseline?21:27);
    doc.circle(start+4,y+4,4).fill(color);
    text(label,start+14,y,w/2-85,11,muted);
    endText(n,start+(w-16)/2-10,y,true);
  });

  card(satisfactionY,544-satisfactionY,icons.Star,"#9a5307","03. Weekly Client Satisfaction","Follow up on ratings of 1–3",[
    ["Satisfaction",display(r.satisfactionPercent,"%"),accent],
    ["Avg. Rating",display(r.rating?.toFixed(1),"/5")],
    ["Feedback Received",received(counts.received)],
  ]);
  const {pending,review,unrated}=counts;
  const flags=[
    [pending?icons.CircleAlert:icons.CircleCheck,pending?"#a35508":accent,
      pending+" feedback form"+(pending===1?"":"s")+" pending"],
    [review?icons.MessageCircle:icons.CircleCheck,review?"#c93638":accent,
      review+" client"+(review===1?" requires":"s require")+" satisfaction review"],
  ];
  if(unrated) flags.push([icons.Info,muted,unrated+" form"+(unrated===1?"":"s")+" without a rating excluded from the average"]);
  flags.forEach(([symbol,color,label],i)=>{
    const y=satisfactionY+(unrated?82+i*20:87+i*26);
    icon(symbol,y-2,color,14);
    text(label,x+21,y,w-21,11,ink);
  });
}

async function pdf(report) {
  const {default:PDFDocument}=await import("pdfkit");
  const doc=new PDFDocument({size:"A4",layout:"landscape",margin:0,autoFirstPage:false,info:{Title:report.heading}});
  const chunks=[];
  const result=new Promise((resolve,reject)=>{
    doc.on("data",chunk=>chunks.push(chunk));
    doc.on("end",()=>resolve(Buffer.concat(chunks)));
    doc.on("error",reject);
  });
  for (const script of ["gujarati","devanagari"]) {
    doc.registerFont(script,join(import.meta.dirname,"node_modules","@fontsource","noto-sans-"+script,"files",
      "noto-sans-"+script+"-"+script+"-400-normal.woff"));
  }
  const left=34, width=773, bottom=545;
  let y, page=0;
  const text=(s,x,top,w,size=9,color="#1a3934",bold=false)=>{
    const chunks=String(s).replace(/[\r\n\t]+/g," ").match(/[\u0A80-\u0AFF]+|[\u0900-\u097F]+|[^\u0A80-\u0AFF\u0900-\u097F]+/gu)||[];
    const end=x+w;
    for (const chunk of chunks) {
      const gu=/[\u0A80-\u0AFF]/u.test(chunk), hi=/[\u0900-\u097F]/u.test(chunk);
      doc.font(gu?"gujarati":hi?"devanagari":bold?"Helvetica-Bold":"Helvetica").fontSize(size).fillColor(color);
      let str=chunk;
      if(doc.widthOfString(str)>end-x) {
        while(str.length && doc.widthOfString(str+"...")>end-x) str=str.slice(0,-1);
        str+="...";
      }
      if(end-x>6) doc.text(str,x,top-(gu||hi?2:0),{lineBreak:false});
      if(str!==chunk) break;
      x+=doc.widthOfString(str);
    }
  };
  function newPage(note=report.note) {
    page++;
    doc.addPage();
    text("PDC    /    CLIENT MONITORING",left,23,420,9,"#096653",true);
    text(report.heading,left,40,540,19,"#133C36",true);
    text(report.subtitle,585,45,230,11,"#2F5950");
    text(note,left,66,width,9,"#506862");
    doc.rect(left,555,width,1).fill("#D0E0DA");
    text("Private  /  For the assigned coaching team only",left,565,550,9,"#53665F");
    text("Page "+page,751,565,65,9,"#53665F");
    y=92;
  }
  if(report.cards) {
    const {active,date}=report.cards;
    newPage((active||"No")+" active client"+(active===1?"":"s")+" on "+date+" · Weekly check-ins through the selected date");
    await drawReview(doc,text,report.cards,left,width);
  }
  newPage();
  for(const {title,keys,values,widths} of exportTables(report).filter(s=>!s.sheet)) {
    const unit=width/widths.reduce((a,b)=>a+b,0);
    const row=(items,header,even)=>{
      doc.rect(left,y,width,20).fill(header?"#0B6355":even?"#EDF6F3":"#F9FBFA");
      let x=left;
      items.forEach((value,i)=>{
        const w=widths[i]*unit;
        text(value,x+5,y+6,w-10,header?8.5:9,header?"#FFFFFF":"#183930",header);
        x+=w;
      });
      y+=20;
    };
    const start=()=>{
      if(y+65>bottom) newPage();
      text(title,left,y,width,12,"#173F37",true); y+=19;
      row(keys,true);
    };
    // Keep short weekly tables together when they fit on a single page.
    if(report.cards && values.length<=8 && y+39+values.length*20>bottom) newPage();
    start();
    if(!values.length) row(["None"],false,true);
    values.forEach((v,i)=>{
      if(y+20>bottom) {newPage();start();}
      row(v,false,i%2===0);
    });
    y+=15;
  }
  doc.end();
  return result;
}

export function createMonitorReports({db,monitoring,body,fail,audit}) {
  return async (req,url,u,json,res)=>{
    if(req.method!=="POST") fail("Use POST.",405);
    const input=await body(req);
    if(!input || typeof input!=="object" || Array.isArray(input)) fail("Invalid request.");
    const current=db.prepare("SELECT * FROM users WHERE id=? AND active=1 AND role=?").get(u.id,u.role);
    if(!current) fail("Please log in.",401);
    if(Object.hasOwn(current,"pages")) u={...u,pages:current.pages};
    const asking=url.pathname==="/api/monitor/ask";
    if (!can(u,asking ? "monitor-ai" : "monitor-reports")) fail("This page is unavailable for your account.",403);
    const data=monitoring.snapshot(u,input.date,asking?366:7);
    if(asking) {
      if(typeof input.question!=="string" || !input.question.trim() || input.question.length>350) fail("Enter a question up to 350 characters.");
      if(input.clientId && !data.clients.some(c=>c.id===input.clientId)) fail("Select an available client.",403);
      const response=answer(data,input.question,input.clientId);
      const page={progress:"progress",team:"team",ranking:"team",priority:"pending",
        summary:"reports",weightProgress:"reports",satisfaction:"reports"}[response.intent];
      if (page && !can(u,"monitor-"+page)) fail("You do not have access to this monitoring page.",403);
      audit(u,"monitor_query",response.intent);
      return json(response);
    }
    const {period,format}=input;
    if(!["daily","weekly"].includes(period)||!["xlsx","pdf"].includes(format)) fail("Select a report period and format.");
    if(input.clientIds!==undefined) {
      if(!Array.isArray(input.clientIds)) fail("Choose clients to include.");
      const ids=new Set(input.clientIds);
      data.clients=data.clients.filter(c=>ids.has(c.id));
      if(data.clients.length!==ids.size) fail("Your assignments have changed. Refresh the monitor.",403);
    }
    const report=buildReport(data,period);
    const bytes=await (format==="xlsx"?excel(report):pdf(report));
    audit(u,"monitor_export_"+period+"_"+format,data.date);
    res.writeHead(200,{
      "Content-Type":format==="xlsx"?"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet":"application/pdf",
      "Content-Disposition":'attachment; filename="PDC-'+period+'-'+data.date+'.'+format+'"',
      "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"
    });
    res.end(bytes);
  };
}
