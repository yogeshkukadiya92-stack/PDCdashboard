// The dashboard, downloadable reports and local assistant share the same arithmetic.
export const slots = ["morning", "afternoon", "evening"];
export const hasPhoto = meal => !!(meal?.photoId || meal?.hasPhoto);
export const shift = (date, n) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0,10);
export function range(start,end) {
  const dates=[];
  for (let date=start;date<=end;date=shift(date,1)) dates.push(date);
  return dates;
}
export function review(day, perMeal) {
  const required = perMeal ? slots.filter(s => day.meals[s]) : ["daily"];
  const received = required.filter(slot => day.feedback.some(f => slot === "daily" || f.slot === slot));
  return {required,received,done:received.length===required.length};
}
export function monitoringRows(data) {
  const names = new Map(data.users.map(u => [u.id,u.name]));
  return data.clients.map(c => {
    const days = new Map(c.days.map(d => [d.date,d]));
    const day = days.get(data.date) || {date:data.date,meals:{},feedback:[]};
    const coachId = c.profile.coachId || c.profile.nutritionistId;
    const coach = names.get(coachId) || (!coachId && c.nutritionist) || "Unassigned";
    return {c,days,day,coach,coachKey:coachId || "name-"+coach,
      leader:names.get(c.profile.leaderId) || "Unassigned",
      week:c.weeks.find(w=>w.weekStart===data.weekStart),
      feedback:review(day,data.settings.feedbackMode==="meal")};
  });
}
const avg = arr => arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length:null;

// Each week holds one weigh-in and one form. The two can arrive on different days.
function weeklyWeight(week, startDate, through) {
  if (!Number.isFinite(week?.weight) || week.weight <= 0) return null;
  const date = week.weightDate || week.date || week.weekStart;
  return date < startDate || date < week.weekStart || date > through ? null : week.weight;
}

// An earlier reading is context for a missing check-in, never a new weekly entry.
export function weightSummary(client, through) {
  let first = null, latest = null;
  for (const week of client.weeks) {
    const weight = weeklyWeight(week, client.startDate || "", through);
    if (weight == null) continue;
    const date = week.weightDate || week.date || week.weekStart;
    if (!first || date < first.date) first = {date,weight};
    if (!latest || date > latest.date) latest = {date,weight};
  }
  return {
    start:client.profile.startWeight ?? first?.weight ?? null,
    inferred:client.profile.startWeight == null && !!first,
    latest,
  };
}

export function weeklyFeedback(week, startDate, data) {
  const date = week?.formDate || week?.date || week?.weekStart;
  const completed = !!week?.completed && date >= data.weekStart && date <= data.date && date >= startDate;
  const score = week?.satisfaction;
  const rating = completed && Number.isInteger(score) && score >= 1 && score <= 5 ? score : null;
  return {completed,rating};
}

export function weeklyReview(rows, data) {
  const groups = {reduced:[], unchanged:[], increased:[], missingWeight:[], baseline:[],
    received:[], pending:[], review:[], unrated:[]};
  const meals = [0,0,0], clients = [], scores = [];
  const priorMonday = shift(data.weekStart,-7), priorSunday = shift(data.weekStart,-1);
  let lossHundredths = 0;
  for (const {c,day,week} of rows) {
    if (!c.active || c.profile.paused) continue;
    const {id,startDate = ""} = c;
    slots.forEach((slot,i) => { if (day.meals[slot]) meals[i]++; });

    const prior = c.weeks.find(w => w.weekStart === priorMonday);
    const previousWeight = weeklyWeight(prior,startDate,priorSunday);
    const weight = weeklyWeight(week,startDate,data.date);
    let change = null, status = weight == null ? "missingWeight" : "baseline";
    if (weight != null && previousWeight != null) {
      const delta = Math.round(weight*100) - Math.round(previousWeight*100);
      change = delta / 100;
      status = delta < 0 ? "reduced" : delta > 0 ? "increased" : "unchanged";
      if (delta < 0) lossHundredths -= delta;
    }
    groups[status].push(id);

    const {completed,rating} = weeklyFeedback(week,startDate,data);
    groups[completed ? "received" : "pending"].push(id);
    if (rating != null) {
      scores.push(rating);
      if (rating <= 3) groups.review.push(id);
    } else if (completed) groups.unrated.push(id);
    clients.push({id,previousWeight,weight,change,status,rating,completed});
  }
  const active = clients.length, mean = avg(scores);
  return {active,meals,foodPercent:active ? Math.round(100*meals.reduce((a,b)=>a+b,0)/(3*active)) : null,
    reducedKg:groups.reduced.length || groups.increased.length || groups.unchanged.length ? lossHundredths/100 : null,
    averageReduction:groups.reduced.length ? Math.round(lossHundredths/groups.reduced.length)/100 : null,
    rating:mean == null ? null : Math.round(mean*10)/10,
    satisfactionPercent:mean == null ? null : Math.round(mean*20),
    groups,clients};
}

export function totals(list, dates, data) {
  let days=0, received=0, expected=0, meals=0, clients=0, completed=0, weight=0, form=0, photos=0;
  const times=[], ratings=[], bySlot=[0,0,0];
  for (const {c,days:map,week} of list) {
    let included=false;
    for(const date of dates) {
      if (c.servicePeriods?.some(p=>date>=p.from && (!p.to || date<p.to))) continue;
      if (date===data.date ? !c.active :
        (c.profile.paused || c.archived || c.status!=="Active" || c.startDate>date || (c.endDate && c.endDate<date))) continue;
      included=true;
      days++;
      const d=map.get(date)||{meals:{},feedback:[]};
      const checked=review(d,data.settings.feedbackMode==="meal");
      slots.forEach((s,i)=>{if(d.meals[s]) {bySlot[i]++; meals++; if(hasPhoto(d.meals[s])) photos++;}});
      expected+=checked.required.length;
      received+=checked.received.length;
      if(checked.done && slots.every(s=>d.meals[s])) completed++;
      for(const slot of checked.received) {
        const at = slot==="daily" ? Math.min(...Object.values(d.meals).map(m=>Date.parse(m.at))) : Date.parse(d.meals[slot].at);
        const replies = d.feedback.filter(f=>slot==="daily"||f.slot===slot)
          .map(f=>Date.parse(f.at)-at).filter(n=>Number.isFinite(n)&&n>=0);
        if(replies.length) times.push(Math.min(...replies)/60000);
      }
    }
    if (included) {
      clients++;
      if(week?.weight!=null) weight++;
      if(week?.completed) form++;
      if(week?.completed && week?.support!=null) ratings.push(week.support);
    }
  }
  return {days,clients,meals,photos,bySlot,expected,received,completed,weight,form,
    response:avg(times),support:avg(ratings)};
}
export function groupsFor(rows,dates,data,byLeader=false) {
  const groups=new Map();
  for(const row of rows) {
    const key = byLeader ? row.c.profile.leaderId : row.coachKey;
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(row);
  }
  return [...groups.values()].map(group=>({
    name:byLeader?group[0].leader:group[0].coach,
    ...totals(group,dates,data),
  })).filter(r=>r.days).sort((a,b)=>b.expected-b.received-(a.expected-a.received));
}
