// Local nearest-neighbour intent classifier. Only aggregate functions below can
// answer a question. Client names, records and questions never train the model.
import {groupsFor, hasPhoto, monitoringRows, range, shift, slots, totals, weeklyReview} from "./monitor-metrics.js";

const training = {
  photos: ["કોના ફોટા બાકી છે","ફોટા નથી", "ફોટો નથી મોકલ્યો", "which clients sent photos", "food photos received","who sent no photos today", "no food photos", "missing photos", "કોનો એક પણ ફોટો નથી આવ્યો", "આજે કયા clientsએ એક પણ ફોટો નથી મોકલ્યો", "aaje kone photo nathi moklyo", "आज किसने फोटो नहीं भेजी"],
  meals: ["किसने खाना नहीं भेजा","meals received","ભોજન બાકી છે","which meals are missing", "missing food", "meals pending", "missing breakfast lunch dinner", "બાકી ભોજન", "કોનું જમવાનું બાકી છે", "खाना बाकी है", "kaya meal baki che"],
  inactive: ["inactive clients","inactive for days","છેલ્લા દિવસથી inactive clients બતાવ","નિષ્ક્રિય ક્લાયન્ટ","कितने दिन से निष्क्रिय","no activity","no check ins"],
  weight: ["weight pending","missing weight this week","weekly weight update","who lost weight","who gained weight","આ અઠવાડિયે કોનું વજન ઘટ્યું","આ અઠવાડિયે કોનું વજન વધ્યું", "આ અઠવાડિયે કોનું weight update નથી આવ્યું", "વજન બાકી છે", "वजन अपडेट बाकी", "konu weight baki che"],
  weightProgress: ["weekly weight progress","this week weight progress","client weight progress","weekly weight reduction","weekly weight loss report","total weight loss this week","આ અઠવાડિયે વજન કેટલું ઘટ્યું","વજનનો સાપ્તાહિક રિપોર્ટ","इस हफ्ते कितना वजन घटा","साप्ताहिक वजन रिपोर्ट"],
  satisfaction: ["weekly client satisfaction","satisfaction score","client satisfaction review","low ratings","low rated clients","who gave a low rating","average rating","ક્લાયન્ટનો સંતોષ","સેટિસ્ફેક્શન રિપોર્ટ","કોનું રેટિંગ ઓછું છે","ग्राहक संतुष्टि","कम रेटिंग किसने दी"],
  form: ["weekly feedback pending", "client feedback form","weekly survey","સાપ્તાહિક ફોર્મ બાકી","ક્લાયન્ટ ફીડબેક","સાપ્તાહિક પ્રતિસાદ", "साप्ताहिक फॉर्म", "weekly form baki"],
  feedback: ["clients with pending feedback","feedback pending","pending feedback","ફીડબેક બાકી છે","coach feedback pending","clients missing coach feedback","feedback due","કોને કોચનો ફીડબેક બાકી છે","कोच का फीडबैक बाकी", "feedback baki che"],
  ranking: ["coach with most feedback pending","which coach has the most pending feedback", "કયા coachના સૌથી વધારે feedback pending છે", "કયા કોચનું સૌથી વધુ ફીડબેક બાકી છે", "किस कोच का सबसे ज्यादा फीडबैक बाकी है","kaya coach na vadhare feedback baki che"],
  progress: ["progress last days","weight trend","weight history","show progress","client progress","client history","છેલ્લા દિવસનો progress બતાવ","વજનમાં ફેરફાર","પ્રગતિ બતાવો","प्रगति दिखाओ","progress batavo"],
  priority: ["who should I call today", "priority follow ups", "pending alerts", "overdue clients", "આજે મારે personally કોને call કરવો જોઈએ", "કોને ફોન કરું", "બાકી ફોલોઅપ","किसे कॉल करूं", "aaje kone call karu"],
  team: ["team performance", "team report today", "coach report","મને આખી ટીમનો આજનો report આપ","ટીમનો રિપોર્ટ", "टीम की रिपोर्ट", "team no report"],
  active: ["active client list", "show me my clients", "my clients", "active clients બતાવો", "મારા ક્લાયન્ટ બતાવો", "मेरे क्लाइंट"],
  summary: ["daily summary", "weekly report", "this week report", "weekly summary", "weekly review", "daily report", "active clients", "today overview", "આજનો રિપોર્ટ", "આજનો સારાંશ", "આ અઠવાડિયાનો રિપોર્ટ", "સાપ્તાહિક રિપોર્ટ", "साप्ताहिक रिपोर्ट", "आज की रिपोर्ट", "aaj no report"],
};
const clean = s => s.normalize("NFC").toLowerCase().replace(/[૦-૯०-९]/g,n=>String(n.charCodeAt(0)%16-6))
  .replace(/[^\p{L}\p{M}\p{N}]+/gu," ").trim();
function grams(phrase) {
  const features = new Set();
  for(const word of clean(phrase).split(" ")) {
    if(word.length<2 || /^\d+$/.test(word)) continue;
    const padded="^"+word+"$";
    features.add("word:"+word);
    for(let i=0;i+3<=padded.length;i++) features.add(padded.slice(i,i+3));
  }
  return features;
}
const examples=Object.entries(training).flatMap(([intent,list])=>list.map(s=>({intent, features:grams(s)})));
const frequencies=new Map();
for(const {features} of examples) for(const key of features) frequencies.set(key,1+(frequencies.get(key)||0));
const weight=key=>Math.log(1+examples.length/(frequencies.get(key)||1))**2;
const size=set=>Math.sqrt([...set].reduce((sum,k)=>sum+weight(k),0));
for(const sample of examples) sample.norm=size(sample.features);
export function classify(q) {
  const tokens=grams(q), norm=size(tokens);
  let best=0.29, intent="unknown";
  for (const sample of examples) {
    let dot=0;
    for(const k of sample.features) if(tokens.has(k)) dot+=weight(k);
    const score=dot/(sample.norm*norm);
    if(score>best) {intent=sample.intent; best=score;}
  }
  return intent;
}
const slotWords = { morning:/morning|breakfast|સવાર|નાસ્ત|savare|सुबह|नाश्ता/,afternoon:/lunch|afternoon|બપોર|bapor|दोपहर/,evening:/dinner|evening|સાંજ|રાત|sanj|शाम|रात/ };
// A generic dashboard term can also be a word in an account's display name.
const clientTerms=new Set(["client","clients","ક્લાયન્ટ","ક્લાયન્ટ્સ","क्लाइंट","ग्राहक"]);
function namedClient(rows,q) {
  const pad=" "+q+" ";
  const exact=rows.filter(({c})=>!clientTerms.has(clean(c.name)) && pad.includes(" "+clean(c.name)+" "));
  if(exact.length) return exact;
  return rows.filter(({c})=>clean(c.name).split(" ").some(w=>w.length>=3 && !clientTerms.has(w) && pad.includes(" "+w+" ")));
}
const feedbackText = r => r.received+"/"+r.expected;
function weeklyDetails(report) {
  const {groups:g,reducedKg,averageReduction,satisfactionPercent,rating,active,meals,foodPercent}=report;
  const loss=reducedKg==null ? "No comparable weights" : reducedKg+" kg lost";
  const average=averageReduction==null ? "" : " · "+averageReduction+" kg per losing client";
  const score=rating==null ? "No ratings yet" : satisfactionPercent+"% · "+rating.toFixed(1)+"/5";
  return {
    food:foodPercent==null ? "No active clients" : foodPercent+"% · "+slots.map((s,i)=>meals[i]+"/"+active+" "+s).join(" · "),
    weight:[
      {name:"Weight progress",detail:loss+average},
      {name:"Weight updates",detail:g.reduced.length+" reduced · "+g.unchanged.length+" unchanged · "+
        g.increased.length+" increased · "+g.missingWeight.length+" missing · "+g.baseline.length+" without prior weight"},
    ],
    satisfaction:[
      {name:"Client satisfaction",detail:score+" · "+g.review.length+" for review (1–3/5)"},
      {name:"Weekly feedback",detail:g.received.length+"/"+active+" received · "+g.pending.length+" pending · "+g.unrated.length+" unrated"},
    ],
  };
}
export function answer(data,question,clientId="") {
  const q=clean(question);
  const all=monitoringRows(data);
  const selected=clientId?all.filter(r=>r.c.id===clientId):namedClient(all,q);
  const limit=Number(q.match(/(\d+)\s*(?:days?|દિવસ|दिन|divas)/)?.[1]);
  const slot=slots.find(s=>slotWords[s].test(q));
  const specific = selected.length===1;
  const phrase=specific?q.replace(clean(selected[0].c.name),""):q;
  let intent=classify(phrase);
  if(intent==="ranking" && !/coach|team|કોચ|कोच|most|સૌથી|ज्यादा/.test(q)) intent="feedback";
  if((slot||/ફોટ|photo|फोट/.test(q)) && !/feedback|ફીડબેક|फीडबैक/.test(q))
    intent=/photo|ફોટ|फोट/.test(q)?"photos":"meals";
  const positive=!/not |hasn|haven|missing|pending|without|no |બાકી|નથી|નહિ|नहीं|बाकी|nathi|baki/.test(q) &&
    /sent|received|submitted|logged|completed|done|updated|મોકલ|મળ્યા|આવ્યા|આવ્યું|ભર્યું|ભરી|આપ્યો|ભેજ|અપલોડ|भेज|आया|मिला|दिया|mokl|aavya|aavyu/.test(q);
  const previous=new Map();
  for(const task of data.followups||[]) {
    if(!previous.has(task.clientId)) previous.set(task.clientId,[]);
    previous.get(task.clientId).push(task);
  }
  const response=(title,items=[],note="")=>({date:data.date,intent,title,items,note});
  if ((clientId && !specific) || selected.length>1) return response("Select one client to narrow your question.");
  if (/yesterday|last week|ગઈ કાલ|ગઈકાલ|कल |ગયા અઠવાડિયા|gaikale/.test(q))
    return response("Choose the date on the monitor first, then repeat the question without the time phrase.");
  if (intent==="unknown") return response("I couldn’t match that question to a monitoring report.",[],"Try a question about photos, feedback, weight, inactivity, progress, calls or the team.");
  const rows=(specific?selected:all).filter(r=>r.c.active);
  const item=(r,detail)=>({name:r.c.name,clientId:r.c.id,detail});
  const results=(title,test,detail,note)=> {
    const matches=rows.filter(test);
    return response(title+" · "+matches.length+" / "+rows.length,matches.map(r=>item(r,detail(r))),note);
  };
  if (specific && !rows.length && intent!=="progress") {
    const state=selected[0].c.service?.state;
    return response(state==="stopped" ? "Service stopped." : state==="paused" ? "Service paused." :
      "This client is outside their active plan.");
  }
  if(intent==="active") return results("Active clients",()=>true,r=>r.coach);
  if(intent!=="weightProgress" && /weight|વજન|वजन|vajan/.test(q) && /lost|loss|gain|ઘટ|વધ|बढ़|घट|vadh|ghat/.test(q) && !specific) {
    // This compares two weeks and uses the same permission as the weight report.
    intent="weightProgress";
    const increase=/gain|વધ|बढ़|vadh/.test(q);
    const byId=new Map(rows.map(r=>[r.c.id,r]));
    const compared=weeklyReview(rows,data).clients.filter(c=>c.status===(increase?"increased":"reduced"))
      .map(c=>item(byId.get(c.id),c.change+" kg"));
    return response((increase?"Weight increased":"Weight decreased")+" · "+compared.length,compared,
      "This week compared with last week. Only clients with both measurements are counted.");
  }
  const weekly=/this week|weekly|અઠવાડિ|સાપ્તાહિક|सप्ताह|साप्ताहिक|हफ्ते|athvadi/.test(q);
  const dates=range(weekly?data.weekStart:data.date,data.date);
  if (intent==="progress") {
    if(!specific) return response("Choose a client or include their name to see progress.");
    if(limit>366) return response("Choose a period of 1 to 366 days.");
    const r=selected[0], n=limit||30;
    const start=shift(data.date,1-n);
    const entries=r.c.weeks.filter(w=>(w.weightDate||w.date)>=start && w.weight!=null);
    const stats=totals([r],range(start,data.date),data);
    const delta=entries.length>=2 ? (entries.at(-1).weight-entries[0].weight).toFixed(1)+" kg change" : "Need two weights for a change";
    return response(r.c.name+" · "+n+" days",[item(r,stats.meals+" meals · "+stats.photos+" photos · "+stats.received+" coach reviews"),
      ...entries.map(w=>({name:w.weightDate||w.date,detail:w.weight+" kg"}))],delta+" · "+start+" to "+data.date);
  }
  if(intent==="satisfaction" || intent==="weightProgress") {
    const report=weeklyReview(rows,data), details=weeklyDetails(report);
    const byId=new Map(rows.map(r=>[r.c.id,r]));
    const period=data.weekStart+" to "+data.date;
    if(intent==="satisfaction") {
      const review=new Set(report.groups.review);
      const low=report.clients.filter(c=>review.has(c.id)).map(c=>{
        const row=byId.get(c.id);
        return item(row,c.rating+"/5 · "+row.coach);
      });
      return response("Weekly client satisfaction",[...details.satisfaction,...low],period);
    }
    const weights=report.clients.map(c=>{
      const detail=c.weight==null ? "Weight missing" : c.previousWeight==null ? c.weight+" kg · No prior weight" :
        c.previousWeight+" → "+c.weight+" kg · "+(c.change>0?"+":"")+c.change+" kg";
      return item(byId.get(c.id),detail);
    });
    return response("Weekly weight progress",[...details.weight,...weights],period+" compared with the previous week");
  }
  if (intent==="team" || intent==="ranking") {
    const teams=groupsFor(rows,dates,data);
    const ranked=intent==="ranking"?teams.filter(t=>t.expected>t.received):teams;
    return response(intent==="ranking"?"Coaches by pending feedback":"Team report",ranked.map(t=>({name:t.name,
      detail:t.clients+" clients · "+feedbackText(t)+" reviews · "+(t.expected-t.received)+" pending"})),dates[0]+" to "+data.date);
  }
  if(intent==="summary") {
    const t=totals(rows,dates,data);
    const details=weekly ? weeklyDetails(weeklyReview(rows,data)) : null;
    return response(t.clients+" active clients",[
      ...(details ? [{name:"Meals on "+data.date,detail:details.food}] : []),
      {name:weekly?"Meals this week":"Meals",detail:t.meals+" / "+t.days*3+" logged · "+t.photos+" photos"},
      {name:"Coach reviews",detail:feedbackText(t)+" completed"},
      ...(details ? [...details.weight,...details.satisfaction] : [{name:"This week",detail:t.weight+" weights · "+t.form+" forms"}]),
      {name:"Overdue on "+data.date,detail:rows.filter(r=>r.c.alerts.length).length+" clients"}],dates[0]+" to "+data.date);
  }
  if(intent==="inactive") {
    const n=limit||data.settings.adminAfter;
    return results("Inactive for "+n+"+ days",r=>r.c.inactiveDays>=n,r=>r.c.inactiveDays+" days · "+r.coach,"No meal or weekly check-in recorded.");
  }
  if(intent==="priority") {
    const reasons=r=>{
      const labels=r.c.alerts.filter(a=>a.type!=="feedback").map(a=>a.label);
      const earlier=previous.get(r.c.id)?.filter(f=>f.missing.some(type=>type!=="feedback"))||[];
      if(earlier.length) labels.push(earlier.length+" earlier follow-ups");
      return labels;
    };
    rows.sort((a,b)=>b.c.inactiveDays-a.c.inactiveDays||b.c.alerts.length-a.c.alerts.length);
    return results("Follow-up calls",r=>reasons(r).length,
      r=>reasons(r).join(" · "),"Overdue client actions, longest inactivity first. No calls were placed.");
  }
  if(positive) {
    if(intent==="weight") return results("Weight recorded",r=>r.week?.weight!=null,r=>r.week.weight+" kg","Week of "+data.weekStart);
    if(intent==="form") return results("Weekly form received",r=>r.week?.completed,r=>r.coach,"Week of "+data.weekStart);
    if(intent==="feedback") return results("Coach feedback recorded",r=>r.day.feedback.length,r=>r.coach);
    const logged=r=>(slot?[slot]:slots).filter(key=>intent==="photos"?hasPhoto(r.day.meals[key]):r.day.meals[key]);
    return results(intent==="photos"?"Food photos received":"Meals recorded",r=>logged(r).length,r=>logged(r).join(", "));
  }
  if(intent==="weight") return results("Weight pending",r=>r.week?.weight==null,r=>r.coach,"Week of "+data.weekStart);
  if(intent==="form") return results("Weekly form pending",r=>!r.week?.completed,r=>r.coach,"Week of "+data.weekStart);
  if(intent==="feedback") return results("Coach feedback pending",r=>!r.feedback.done,
    r=>r.coach+" · "+r.feedback.required.filter(s=>!r.feedback.received.includes(s)).join(", "));
  const required=slot?[slot]:slots;
  const photo=intent==="photos";
  const missing=r=>required.filter(s=>photo?!hasPhoto(r.day.meals[s]):!r.day.meals[s]);
  return results(photo?(slot?"No "+slot+" photo":"No food photos"):(slot?"Missing "+slot:"Missing meals"),
    r=>photo?missing(r).length===required.length:missing(r).length>0,r=>photo?r.coach:missing(r).join(", "),
    photo?"Manual logs without images do not count as photos.":"Counts both photo and manual entries.");
}
