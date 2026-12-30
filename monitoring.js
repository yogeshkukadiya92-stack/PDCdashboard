/* Coaching workspace. All client records, photos and assignments are server scoped. */
(() => {
  const root = document.getElementById("view-monitor");
  const slots = ["morning", "afternoon", "evening"];
  let metrics, shift;
  const weekdays = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
  const titles = {
    morning: "Morning", afternoon: "Afternoon", evening: "Evening", daily: "Daily",
    feedback: "Coach feedback", weight: "Weight", form: "Weekly form", inactive: "Inactive",
  };
  const tabs = {
    live: "Live monitor", pending: "Pending", food: "Food photos", feedback: "Coach feedback",
    weekly: "Weekly check-ins", progress: "Progress", team: "Team performance",
    reports: "Reports", settings: "Settings",
  };
  const compactTabs = {live:"Live", food:"Photos", feedback:"Feedback", weekly:"Weekly", team:"Team"};
  const defaults = () => ({
    tab: "live", demoStep: -1, query: "", coach: "", filter: "tracked", client: "", page: 0, priorPage: 0,
    period: "daily", groupBy: "coach", reviewGroup: "", breakdown: false, days: 90, selectedDate: "",
  });
  let ui = defaults(), data, people, rows = [], request = 0;
  const e = (x) => String(x ?? "").replace(/[&<>"']/g, (ch) =>
    ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[ch]);
  const fmt = (date) => date ? new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", {
    day:"numeric", month:"short", year:"numeric", timeZone:"UTC",
  }) : "—";
  const time = (at) => at ? new Date(at).toLocaleTimeString("en-IN", {
    hour:"numeric", minute:"2-digit", timeZone:"Asia/Kolkata",
  }) : "—";
  const stamp = at=>new Date(at).toLocaleString("en-IN",{day:"numeric",month:"short",hour:"numeric",minute:"2-digit",timeZone:"Asia/Kolkata"});
  const number = (x, unit = "") => x != null && x !== "" ? e(x) + unit : "—";
  const count = (list, test) => list.filter(test).length;
  const pct = (num, den) => den ? Math.round(100 * num / den) + "%" : "—";
  const canManage = () => ["admin","manager"].includes(data.role);
  const allowed = key => key==="live" || data?.access?.[key]===true;
  function canEdit(tab) {
    if (tab==="profile") return true;
    if (tab==="service") return canManage();
    if (tab==="share") return canManage() && allowed("weekly");
    if (tab==="meal") return allowed("food");
    return ["feedback","weekly"].includes(tab) && allowed(tab);
  }
  const option = (key,label,value) =>
    `<option value="${e(key)}" ${key === value ? "selected":""}>${e(label)}</option>`;
  const button = (attr,label,cls="ghost-button") =>
    `<button type="button" ${attr} class="${cls}">${e(label)}</button>`;
  const choices = (items, selected, attr) =>
    `<div class="mon-choices">${Object.entries(items).map(([key,label]) =>
      button(`data-${attr}="${key}" aria-pressed="${selected === key}"`, label, "")).join("")}</div>`;
  const empty = (heading, detail="", cta="") =>
    `<div class="mon-empty"><strong>${e(heading)}</strong>${e(detail)}${cta ? "<div>"+cta+"</div>":""}</div>`;
  const panel = (body) => `<section class="mon-panel mon-stack">${body}</section>`;
  const header = (heading, detail="", actions="") =>
    `<div class="mon-bar"><div><h3>${e(heading)}</h3>${detail ? `<p class="mon-caption">${e(detail)}</p>`:""}</div>${actions}</div>`;
  const table = (head,body,cls="") =>
    `<div class="mon-table ${cls}"><table><thead><tr>${head.map(h=>`<th scope="col">${e(h)}</th>`).join("")}</tr></thead>
      <tbody>${body.map(r=>r.frozen ? frozenRow(r.frozen,head.length,cls==="mon-matrix") :
        `<tr>${r.map((c,i)=>`<td data-col="${e(head[i])}">${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  const editAttrs = (c,tab,date=data.date,slot="") =>
    `data-mon-edit="${tab}" data-client-id="${e(c.id)}" data-date="${e(date)}" data-slot="${e(slot)}"`;
  const edit = (c,tab,label,date,slot,cls="ghost-button") =>
    canEdit(tab) ? button(editAttrs(c,tab,date,slot),label,cls) : "";
  const person = (id) => people.get(id)?.name || "Unassigned";
  const coach = c => c.profile.coachId ? person(c.profile.coachId) :
    (c.profile.nutritionistId ? person(c.profile.nutritionistId) : c.nutritionist || "Unassigned");
  const coachKey = c => c.profile.coachId || c.profile.nutritionistId || "name-" + coach(c);
  const frozen = c => ["paused","stopped"].includes(c.service?.state);
  const serviceLabel = c => c.service.state==="stopped" ? "Service stopped" : "Service paused";
  const shortDate = date => date ? date.split("-").reverse().join("/") : "—";
  function planInfo(c) {
    const {months,elapsed,total,remaining}=c.service || {};
    const length=months ? `${months} ${months===1?"month":"months"}` : "PDC";
    const days=total==null ? "" : `Day ${elapsed}/${total}`;
    const dates=fmt(c.startDate)+" – "+fmt(c.endDate);
    const summary=[length,days,total==null ? "" : remaining+(remaining===1?" day left":" days left"),dates].filter(Boolean).join(" · ");
    return `<span class="mon-plan" title="${e(summary)}">
      <span class="mon-plan-days"><span>${e(length)}</span>${days ? `<b>${e(days)}</b><span>${e(remaining)} left</span>` : ""}</span>
      <span class="mon-plan-dates" aria-label="Start ${e(fmt(c.startDate))}, end ${e(fmt(c.endDate))}">${e(shortDate(c.startDate))} – ${e(shortDate(c.endDate))}</span>
    </span>`;
  }
  const clientName = c => (allowed("progress") ? button(`data-mon-client="${e(c.id)}"`,c.name,"mon-name") :
    `<strong class="mon-name">${e(c.name)}</strong>`)+planInfo(c);
  function serviceAction(c) {
    if (!canManage() || data.date!==data.today || (!c.active && !frozen(c))) return "";
    const label=c.service?.state==="paused" ? "Resume / Stop" : frozen(c) ? "Resume service" : "Pause / Stop";
    return button(`${editAttrs(c,"service")} aria-label="${label} · ${e(c.name)}"`,label,"mon-service-action");
  }
  function serviceNotice(c) {
    const since=c.service.since;
    return `<div class="mon-service-notice"><strong>${serviceLabel(c)}</strong>
      <span>${since ? "Frozen since "+fmt(since)+" · " : ""}Updates and reminders are off</span></div>`;
  }
  function frozenRow(c,columns,live) {
    return `<tr class="mon-frozen"><td>${clientName(c)}</td><td colspan="${columns-(live?3:2)}">${serviceNotice(c)}</td>
      ${live ? `<td data-col="Meetings">${meetingCell(c)}</td>` : ""}
      <td>${serviceAction(c) || (allowed("progress") ? button(`data-mon-client="${e(c.id)}"`,"History","mon-link") : "")}</td></tr>`;
  }
  const image = (meal, consent) => meal.photoId && !consent
    ? '<span class="mon-manual">Private</span>'
    : meal.photoId
    ? `<img loading="lazy" alt="Food photo" src="/api/monitor/photo/${encodeURIComponent(meal.photoId)}">`
    : '<span class="mon-manual">Manual entry</span>';
  const mealMode = () => data.settings.feedbackMode === "meal";
  function buildRows(snapshot) {
    return metrics.monitoringRows(snapshot).map(row => {
      const {c,day,week,feedback}=row;
      const late = new Set(c.alerts.map(a => a.type));
      const submitted = slots.every(k => day.meals[k]);
      const complete = submitted && feedback.done &&
        (week?.weight != null || !late.has("weight")) && (week?.completed || !late.has("form"));
      return { ...row, late, submitted, complete };
    }).sort((a,b) => Number(b.c.active) - Number(a.c.active) ||
      b.c.inactiveDays - a.c.inactiveDays || b.late.size - a.late.size ||
      a.c.name.localeCompare(b.c.name));
  }
  function statusCell(row,key,interactive=true) {
    const {c,day,week,feedback,late} = row;
    const meal = day.meals[key];
    const tab = slots.includes(key) ? "meal" : key === "feedback" ? "feedback" : "weekly";
    const waiting = !c.active || (key === "feedback" && !feedback.required.length);
    const done = meal ? (metrics.hasPhoto(meal) ? "Photo" : "Logged")
      : key === "weight" && week?.weight != null ? number(week.weight," kg")
      : key === "form" && week?.completed ? "Done"
      : key === "feedback" && feedback.required.length && feedback.done ? "Done" : "";
    const due = late.has(key);
    const partial = key === "feedback" && mealMode() && feedback.required.length &&
      `${feedback.received.length}/${feedback.required.length}`;
    const needsReview = key === "feedback" && slots.some(s=>day.meals[s]);
    const state = done ? "ok" : waiting ? "" : due ? "late" : needsReview ? "due" : "";
    const label = done || (waiting ? "—" : partial || (due ? "Overdue" : needsReview ? "Pending" : "Not due"));
    if(!interactive || !canEdit(tab)) return `<span class="mon-status ${state}">${e(label)}</span>`;
    const weight = key==="weight";
    const title = `${c.name} · ${weight ? "Update current weight" : titles[key]} · ${label}${meal ? " · "+time(meal.at) : ""}`;
    const slot = tab==="meal" || weight ? key : "";
    return button(`${editAttrs(c,tab,data.date,slot)} aria-label="${e(title)}" title="${e(title)}"`,label,
      "mon-status "+state+(weight ? " mon-current-weight" : ""));
  }
  const tests = {
    tracked:r=>r.c.active || frozen(r.c), active: r => r.c.active, all: () => true,
    paused:r=>r.c.service?.state==="paused", stopped:r=>r.c.service?.state==="stopped",
    outside:r=>!r.c.active && !frozen(r.c),
    complete:r=>r.c.active && r.complete, pending:r=>r.c.active && r.late.size>0,
    mealsDone:r=>r.c.active && r.submitted,
    intervention:r=>r.c.active && r.c.alerts.some(a=>a.level==="admin" ? canManage() : a.ownerId===currentUser?.id),
    weightDone:r=>r.c.active && r.week?.weight != null, formDone:r=>r.c.active && r.week?.completed,
    missing:r=>r.c.active && !r.submitted, feedback:r=>r.c.active && !r.feedback.done,
    weight:r=>r.c.active && r.week?.weight == null, form:r=>r.c.active && !r.week?.completed,
    inactive:r=>r.c.active && r.c.inactiveDays>=data.settings.adminAfter,
    unassigned:r=>r.c.active && !r.c.profile.coachId && !r.c.profile.nutritionistId,
  };
  const filterNames = {
    tracked:"Active, paused & stopped", active:"Active clients", all:"All clients",
    paused:"Service paused", stopped:"Service stopped", outside:"Outside plan", pending:"Has overdue items",
    missing:"Missing a meal", feedback:"Feedback pending", weight:"Weight pending", form:"Form pending",
    complete:"Complete for the day", inactive:"Inactive for 3+ days", unassigned:"No assigned account",
    mealsDone:"All meals received", intervention:"My intervention required",
    weightDone:"Weight received", formDone:"Form received",
  };
  for (const slot of slots) {
    tests[slot] = r=>r.c.active && r.day.meals[slot];
    filterNames[slot] = titles[slot] + " received";
    tests[slot+"Photo"] = r=>r.c.active && metrics.hasPhoto(r.day.meals[slot]);
    filterNames[slot+"Photo"] = titles[slot] + " photo received";
    tests[slot+"Missing"] = r=>r.c.active && !r.day.meals[slot];
    filterNames[slot+"Missing"] = titles[slot] + " missing";
  }
  function matches(r) {
    const q = ui.query.trim().toLowerCase();
    return (!ui.coach || ui.coach===coachKey(r.c)) &&
      (!q || [r.c.name,r.c.phone,coach(r.c),person(r.c.profile.leaderId)].join(" ").toLowerCase().includes(q));
  }
  function tile(name,value,{den,hint=""}={}) {
    return `<div class="mon-tile"><span>${e(name)}</span><strong>${e(value)}${den!==undefined?`<span> / ${e(den)}</span>`:""}</strong>
      ${den!==undefined?`<div class="mon-meter"><i style="width:${den?pct(value,den):"0%"}"></i></div>`:""}
      ${hint?`<small>${e(hint)}</small>`:""}</div>`;
  }
  function summary(list) {
    const active = list.filter(tests.active), n = active.length;
    const ids = new Set(active.map(r=>r.c.id));
    const earlier = count(data.followups || [], f=>ids.has(f.clientId));
    const feedback = count(active,tests.feedback);
    const metric = (key,label,hint,bar=false) => {
      const value=count(active,tests[key]);
      return `<button type="button" data-mon-filter="${key}" aria-pressed="${ui.filter===key}" aria-controls="monResults" title="${e(hint)}">
        <span>${e(label)}</span><strong>${value}${bar?"/"+n:""}</strong>
        ${bar?`<span aria-hidden="true" class="mon-track"><i style="width:${n?100*value/n:0}%"></i></span>`:""}
      </button>`;
    };
    return `<div class="mon-counts">
        ${metric("active","Active Clients","Show all active clients in this selection")}
        ${metric("mealsDone","All Meal Updates Received","All three meals logged, including manual entries")}
        ${metric("missing","Updates Missing","One or more meals not logged yet, including meals due later")}
        ${metric("intervention","My Intervention Required",canManage()?"Clients with an admin escalation or an alert assigned to you":"Clients with an alert assigned to you")}
      </div>
      <div class="mon-received">
        ${slots.map(s=>metric(s+"Photo",titles[s]+" Food Photos",titles[s]+" photos received on "+fmt(data.date),true)).join("")}
        ${metric("weightDone","Weekly Weight Updates","Weight recorded for the week of "+fmt(data.weekStart),true)}
        ${metric("formDone","Weekly Feedback Forms","Form received for the week of "+fmt(data.weekStart),true)}
      </div>
      <div class="mon-actions mon-quick">
        ${button('data-mon-filter="pending"',count(active,tests.pending)+" overdue","mon-link")}
        ${button('data-mon-filter="feedback" title="Awaiting coach feedback"',feedback+(feedback===1?" needs feedback":" need feedback"),"mon-link")}
        ${earlier?button("data-mon-overdue",earlier+(earlier===1?" earlier follow-up":" earlier follow-ups"),"mon-link"):""}
        ${allowed("reports") ? button('data-mon-weekly aria-label="Weekly review"',"Weekly review","mon-link") : ""}
      </div>`;
  }
  function coachSelect() {
    if (data.role==="coach") return "";
    const coaches = new Map(rows.map(r=>[coachKey(r.c),coach(r.c)]));
    return `<select id="monCoach" aria-label="Coach">${option("","All coaches",ui.coach)}${[...coaches].map(([id,name])=>option(id,name,ui.coach)).join("")}</select>`;
  }
  function tools() {
    const selector=ui.tab==="live" ? "" : coachSelect();
    return `<div class="mon-filters${selector?"":" mon-live-filters"}">
      <label>Search clients<input id="monSearch" type="search" placeholder="Name, phone or team" value="${e(ui.query)}"></label>
      ${selector ? `<label>Coach${selector}</label>` : ""}
      <label>Show<select id="monFilter">${Object.entries(filterNames).map(([k,v])=>option(k,v,ui.filter)).join("")}</select></label>
    </div>`;
  }
  function pageOf(list,draw,limit=30,prior=false) {
    const n = Math.ceil(list.length/limit);
    const prop=prior?"priorPage":"page", attr=prior?"data-mon-prior":"data-mon-page";
    const page=ui[prop]=Math.max(0, Math.min(ui[prop],n-1));
    const start=page*limit;
    return draw(list.slice(start,start+limit)) + (n>1 ? `<div class="mon-bar">
      <small>${start+1}–${Math.min(start+limit,list.length)} of ${list.length}</small>
      <div class="mon-actions">${page ? button(attr+'="-1"',"Previous"):""}${page<n-1 ? button(attr+'="1"',"Next"):""}</div></div>`:"");
  }
  function startingWeight(c) {
    const {start,inferred}=c.weightSummary;
    const label=number(start," kg");
    const hint=inferred ? "<small>First log</small>" : "";
    if (!canManage()) return `<span class="mon-start-weight">${label}</span>${hint}`;
    const title=e(`${c.name} · Edit starting weight · ${label}`);
    return button(`data-mon-start="${e(c.id)}" aria-label="${title}" title="${title}"`,
      start==null ? "Set" : label,"mon-start-weight mon-link")+hint;
  }
  function currentWeight(row) {
    const {latest}=row.c.weightSummary;
    const last=row.week?.weight==null && latest ?
      `<small class="mon-last-weight" title="${fmt(latest.date)}">Last ${number(latest.weight," kg")}</small>` : "";
    return statusCell(row,"weight")+last;
  }
  function starReview({c,week}) {
    const {completed,rating}=metrics.weeklyFeedback(week,c.startDate || "",data);
    if (!completed) return '<span class="mon-no-review" aria-label="No feedback received">—</span>';
    const score=rating==null ? "Not rated" : rating+"/5";
    const stars=rating==null ? score : "★".repeat(rating)+"☆".repeat(5-rating);
    if (!allowed("weekly")) return `<span class="mon-stars" title="${score}">${stars}</span>`;
    const note=week.review || week.comments || "";
    const title=e(`${c.name} · Overall satisfaction ${score} · View feedback`);
    return `<button type="button" class="mon-star-review" ${editAttrs(c,"weekly",data.date,"review")}
        aria-label="${title}" title="${title}">
        <span class="mon-stars${rating==null?" unrated":""}" aria-hidden="true">${stars}</span>
        ${note ? `<span class="mon-review-note">${e(note)}</span>` : ""}
      </button>`;
  }
  function meetingCell(c) {
    const summary = c.meetingSummary;
    if (!summary?.total) return "—";
    const {done,total,nextDate,nextTime} = summary;
    const label = `${done}/${total} done`;
    const title = `${c.name} · ${done} of ${total} meetings completed`;
    if (frozen(c) || !canView("meetings"))
      return `<span class="mon-meetings" title="${e(title)}">${e(label)}</span>`;
    const next = nextDate && nextTime ? ` · Next ${fmt(nextDate)} at ${nextTime} IST` : "";
    const hint = e(title + next + " · Open meeting calendar");
    return button(`data-mon-meetings="${e(c.id)}" data-date="${e(nextDate)}" aria-label="${hint}" title="${hint}"`,
      label,"mon-link mon-meetings");
  }
  function live(list,total) {
    const matrix = pageOf(list,slice=>table(
      ["Client / plan","Morning","Afternoon","Evening","Coach","Starting weight","Current weight","Form","Star review","Meetings","Client file"],
      slice.map(r=>frozen(r.c) ? {frozen:r.c} : [
        clientName(r.c) + (!r.c.active ? "<small>Outside plan</small>" : ""),
        ...[...slots,"feedback"].map(k=>statusCell(r,k)),
        startingWeight(r.c),currentWeight(r),statusCell(r,"form"),starReview(r),meetingCell(r.c),
        `<div class="mon-client-controls">${edit(r.c,"profile",allowed("fullLink")?"Profile & link":"Profile",data.date,"","mon-link")}${serviceAction(r.c)}</div>`,
      ]),"mon-matrix"));
    return `<small role="status">${list.length===total ? total : list.length+" of "+total} ${total===1?"client":"clients"} · Week of ${fmt(data.weekStart)}</small>${matrix}`;
  }
  function earlierFollowups(list) {
    const byId=new Map(list.map(r=>[r.c.id,r.c]));
    const prior=(data.followups||[]).filter(f=>byId.has(f.clientId));
    if(!prior.length) return "";
    return header("Earlier follow-ups · "+prior.length,"Record the missing entries or confirm that a follow-up took place. Closing a follow-up keeps the original attendance unchanged.")+
      pageOf(prior, slice=>table(["Client / plan","Date","Missing updates","Follow-up"], slice.map(f=>{
        const c=byId.get(f.clientId);
        const items=f.missing.map(type=>edit(c,slots.includes(type)?"meal":type==="feedback"?"feedback":"weekly",
          titles[type],f.date,slots.includes(type)?type:"","mon-link") || `<span>${e(titles[type])}</span>`).join("");
        const action=`<details><summary>Mark followed up</summary>
          <form class="mon-resolve" data-client-id="${e(c.id)}" data-date="${e(f.date)}">
            <label>Staff note (optional)<input name="note" maxlength="1000" placeholder="Outcome of contact"></label>
            <button class="primary-button" type="submit">Confirm follow-up</button>
          </form></details>`;
        return [clientName(c),fmt(f.date),'<div class="mon-actions">'+items+'</div>',action];
      })),12,true);
  }
  function pending(list) {
    const priority = {admin:3,leader:2,coach:1};
    const alerts = list.flatMap(r=>r.c.alerts.map(a=>({a,c:r.c})))
      .sort((x,y)=>priority[y.a.level]-priority[x.a.level] || x.a.dueAt.localeCompare(y.a.dueAt));
    const prior=earlierFollowups(list);
    if (!alerts.length) return empty("No overdue updates for this date", "Only items past their scheduled time appear here.")+prior;
    return pageOf(alerts, slice=>table(["Client / plan","Update","Due (IST)","Assigned to","Escalation","Action"],
      slice.map(({a,c})=>{
        const tab = slots.includes(a.type)?"meal":a.type==="feedback"?"feedback":"weekly";
        return [clientName(c),e(a.label),stamp(a.dueAt),e(a.owner),
          `<span class="mon-status ${a.level==="coach"?"due":"late"}">${e(({leader:"Team leader",coach:"Coach",admin:"Admin"})[a.level])}</span>`,
          a.type==="inactive" ? allowed("progress") ? button(`data-mon-client="${e(c.id)}"`,"Review") : "—" :
            edit(c,tab,"Update",data.date,tab==="meal"?a.type:"") || "—"];
      })))+prior;
  }
  function photos(list) {
    return pageOf(list, slice=>slice.map(({c,day})=>frozen(c) ?
      `<article class="mon-frozen mon-frozen-card"><div>${clientName(c)}</div>${serviceNotice(c)}${serviceAction(c)}</article>` :
      `<article class="mon-meals"><div>${clientName(c)}</div>${slots.map(slot=>{
        const meal = day.meals[slot];
        return `<button type="button" ${editAttrs(c,"meal",data.date,slot)} class="mon-photo">
          ${meal ? image(meal,c.profile.consent):'<span class="mon-manual">Add entry</span>'}
          <span>${titles[slot]}<small>${meal ? time(meal.at) + " · " + e(meal.by):"No entry"}</small>
          ${meal?.note ? `<small>${e(meal.note)}</small>`:""}</span></button>`;
      }).join("")}</article>`).join(""), 12);
  }
  const feedbackNotes = day => day.feedback.map(f=>
    `<div class="mon-note">${e(f.text)}<small>${e(titles[f.slot])} · ${e(f.by)} · ${time(f.at)}</small></div>`).join("");
  function feedbackList(list) {
    return pageOf(list,slice=>table(["Client / plan","Meals received","Response","Feedback (IST)","Action"],
      slice.map(r=>frozen(r.c) ? {frozen:r.c} : [clientName(r.c), count(slots,s=>r.day.meals[s]) + " / 3",statusCell(r,"feedback",false),
        feedbackNotes(r.day)||"—",edit(r.c,"feedback","Give feedback",data.date,"","mon-link")])));
  }
  function writtenFeedback(week) {
    const review=week?.review ? `<div><b>Review</b> ${e(week.review)}</div>` : "";
    const feedback=week?.comments ? `<div>${review?"<b>Feedback</b> ":""}${e(week.comments)}</div>` : "";
    return review || feedback ? `<div class="mon-written">${review}${feedback}</div>` : "—";
  }
  function weightSource(w) {
    if (w?.weight == null) return "";
    const source=w.weightSource==="client"?"Client":w.weightSource==="manual"?"Manual":"";
    return source ? `<small title="${e(w.weightBy)}">${source}</small>` : "";
  }
  const weeklyCols = ["Weight","Satisfaction","Diet","Energy","Sleep","Water","Exercise","Support","Review & feedback"];
  const weeklyValues = w => [number(w?.weight," kg")+weightSource(w),number(w?.satisfaction,"/5"),number(w?.diet,"%"),number(w?.energy,"/5"),
    number(w?.sleep,"/5"), number(w?.water," L"),number(w?.exercise," min"),number(w?.support,"/5"),writtenFeedback(w)];
  // Keep edits for the other rows while a staff member saves one weight.
  const weightDrafts = new Map();
  function weightEditor(c,week) {
    if (!c.active) return number(week?.weight," kg")+weightSource(week);
    const draft=weightDrafts.get(c.id);
    const label=e(c.name);
    return `<form class="mon-weight-edit" data-client-id="${e(c.id)}" data-date="${data.date}"
        data-expected="${e(draft ? draft.original : week?.weight)}" autocomplete="off">
        <input type="number" aria-label="Weight in kg for ${label}" placeholder="Enter kg" name="weight"
          step="any" min="1" max="500" required inputmode="decimal" value="${e(draft?.value ?? week?.weight)}">
        <button type="submit" aria-label="Save weight for ${label}" class="primary-button" ${draft?"":"hidden"}>Save</button>
      </form>${weightSource(week)}`;
  }
  function weeklyList(list) {
    const share=canManage();
    return pageOf(list,slice=>table(["Client / plan","Current weight (kg)","Weekly form","Review & feedback",...(share?["Share"]:[])],
      slice.map(({c,week})=>{
        if(frozen(c)) return {frozen:c};
        const {completed:done,rating}=metrics.weeklyFeedback(week,c.startDate || "",data);
        const {start,inferred}=c.weightSummary;
        const baseline=start==null ? "" : `<small>${inferred?"First log":"Start"} · ${number(start," kg")}</small>`;
        const score=rating==null ? "Not rated" : `<span class="mon-score">★ ${rating}/5</span>`;
        const linked=c.profile.formLinkExpiresAt && Date.parse(c.profile.formLinkExpiresAt)>Date.now();
        const form=edit(c,"weekly",done?"View response":"Enter feedback",data.date,"","mon-link")+
          `<small>${done ? [week.formSource==="client"?"Client":"Staff",score].join(" · ") : "Pending"}</small>`;
        const notes=week?.review || week?.comments ? writtenFeedback(week) : "—";
        const link=edit(c,"share","Form link",data.today,"","ghost-button")+(linked?"<small>Link active</small>":"");
        return [clientName(c)+baseline,weightEditor(c,week),form,notes,...(share?[link]:[])];
      }),"mon-weekly-table"));
  }
  function timelineChart(weeks) {
    const points = weeks.filter(w => Number.isFinite(w.weight))
      .map(w=>({date:w.weightDate||w.date, weight:w.weight}));
    if (points.length<2) return empty("Weight trend", "Record weights for at least two weeks to see the chart.");
    const lo = Math.min(...points.map(p=>p.weight)), hi = Math.max(...points.map(p=>p.weight));
    const first = Date.parse(points[0].date), diff = Date.parse(points.at(-1).date) - first;
    const xy = points.map(p=>[
      (Date.parse(p.date)-first)/diff * 580 + 60,
      hi===lo ? 86 : 18 + 132 * (hi-p.weight)/(hi-lo),
    ]);
    return `<figure class="mon-chart"><figcaption>Weight trend (kg)</figcaption>
      <svg viewBox="0 0 660 193" role="img" aria-label="Weekly weight in kilograms. Values are in the weekly history table.">
      ${(lo===hi?[86]:[18,84,150]).map(y=>
        `<path d="M60 ${y}H640" stroke="#dbe6df"/><text x="48" y="${y+5}" text-anchor="end">${(hi-(y-18)/132*(hi-lo)).toFixed(1)}</text>`).join("")}
      <polyline points="${xy.map(p=>p.join(",")).join(" ")}" fill="none" stroke="#0d8377" stroke-width="3" />
      ${xy.map(([x,y],i)=>`<circle cx="${x}" cy="${y}" r="4" fill="#0b655d"><title>${fmt(points[i].date)} · ${points[i].weight} kg</title></circle>`).join("")}
      <text x="58" y="182">${fmt(points[0].date)}</text><text x="640" y="182" text-anchor="end">${fmt(points.at(-1).date)}</text>
      </svg></figure>`;
  }
  function progress() {
    const { c } = rows.find(r=>r.c.id===ui.client) || rows[0];
    ui.client = c.id;
    const profile = c.profile;
    const weeks = [...c.weeks].sort((a,b)=>a.weekStart.localeCompare(b.weekStart));
    const {start,latest,inferred} = c.weightSummary, last = latest?.weight;
    const diff = start!=null && last!=null ? Number((last-start).toFixed(2)) : null;
    const days = [...c.days].sort((a,b)=>b.date.localeCompare(a.date));
    const chooser = [...rows].sort((a,b)=>a.c.name.localeCompare(b.c.name)).map(r=>
      option(r.c.id,r.c.name + (r.c.phone ? " · "+r.c.phone : ""),c.id)).join("");
    const followups=(data.followupHistory||[]).filter(f=>f.clientId===c.id);
    const log=followups.length ? panel(header("Recent follow-ups","Staff notes are only visible to the assigned team and managers.")+
      table(["Missed date","Followed up (IST)","Recorded by","Note"],followups.map(f=>[fmt(f.date),stamp(f.closed),e(f.byName),e(f.note)||"—"]))) : "";
    const showFood=allowed("food"), showFeedback=allowed("feedback");
    const historyTitle=showFood && showFeedback ? "Food and feedback history" : showFood ? "Food history" : "Feedback history";
    const mealSlots=showFood ? slots : [];
    return panel(`<div class="mon-bar"><label>Client<select id="monClient">${chooser}</select></label>
      <div class="mon-actions">${frozen(c) ? "" : edit(c,"meal","Food")+edit(c,"feedback","Coach feedback")+edit(c,"weekly","Weekly check-in")+edit(c,"profile",allowed("fullLink")?"Profile & link":"Profile")}${serviceAction(c)}</div></div>
      <div class="mon-bar mon-plan-summary${frozen(c)?" mon-frozen":""}"><div><h3>${e(c.name)}</h3>${planInfo(c)}</div>
        ${frozen(c) ? serviceNotice(c) : ""}</div>
      <small>${e(/^coach\s/i.test(coach(c))?coach(c):"Coach "+coach(c))} · Team leader ${e(person(profile.leaderId))}</small>
      ${profile.goal?`<p class="mon-note">${e(profile.goal)}</p>`:""}
      <div class="mon-tiles">${tile("Starting weight",number(start," kg"),{hint:inferred ? "First log" : ""})}
      ${tile("Latest weight",number(last," kg"),{hint:latest ? fmt(latest.date) : ""})}
      ${tile("Change", (diff>0?"+":"") + number(diff," kg"))}
      ${tile("Target weight", number(profile.targetWeight," kg"))}</div>
      ${timelineChart(weeks)}`) + log +
      (allowed("weekly") ? panel(`<h3>Weekly history</h3>${weeks.length ? table(["Updated",...weeklyCols],
        weeks.reverse().map(w=>[edit(c,"weekly",fmt(w.date),w.date,"","mon-link"),...weeklyValues(w)])) :
        frozen(c) ? empty("No weekly updates yet") :
        empty("No weekly updates yet","Add a weight or complete the weekly form.",edit(c,"weekly","Add weekly update"))}`) : "") +
      (showFood || showFeedback ? panel(`${header(historyTitle,`Last ${ui.days} days through ${fmt(data.date)}`,
        choices({90:"90 days",365:"1 year"},String(ui.days),"mon-days"))}
        ${!days.length?empty("No daily activity in this period", "Use the date picker to see earlier entries.") :
          pageOf(days,slice=>table(["Day",...mealSlots.map(s=>titles[s]),...(showFeedback ? ["Coach feedback"] : [])],slice.map(d=>[
            fmt(d.date),...mealSlots.map(s=>{
              const m = d.meals[s];
              if (!m) return "—";
              return `<button type="button" class="mon-past" ${editAttrs(c,"meal",d.date,s)}>${image(m,c.profile.consent)}
                <small>${time(m.at)} · ${e(m.by)}</small>${e(m.note)}</button>`;
            }),...(showFeedback ? [feedbackNotes(d)||"—"] : []),
          ])),14)}`) : "");
  }
  function range() {
    return metrics.range(ui.period==="weekly" ? data.weekStart : data.date,data.date);
  }
  const totals = (list,dates) => metrics.totals(list,dates,data);
  function teamTable(list,dates) {
    const results=metrics.groupsFor(list,dates,data,ui.groupBy==="leader");
    if(!results.length) return empty("No active clients in this period");
    return table([ui.groupBy==="leader"?"Team leader":"Coach","Clients","Meals","Feedback","Pending","Completion","Avg. response","Weekly forms","Support"],
      results.map(r=>[
        e(r.name),r.clients,`${r.meals}/${r.days*3}`,`${r.received}/${r.expected}`,r.expected-r.received,
        pct(r.received,r.expected),r.response===null?"—":Math.round(r.response)+" min",
        `${r.form}/${r.clients}`,r.support===null?"—":r.support.toFixed(1)+"/5",
      ]));
  }
  const weightLabels = {
    reduced:"Weight Reduced", unchanged:"Weight Unchanged", increased:"Weight Increased",
    missingWeight:"Weight Update Missing", baseline:"No Prior Week Weight",
  };
  const formLabels = {
    received:"Feedback received", pending:"Feedback pending", review:"Satisfaction review · 1–3 out of 5",
    unrated:"Feedback without a rating",
  };
  function reviewClients(review,list,labels) {
    const key=ui.reviewGroup;
    if (!Object.hasOwn(labels,key) || !review.groups[key].length) return "";
    const byId=new Map(list.map(r=>[r.c.id,r]));
    const ids=new Set(review.groups[key]);
    const members=review.clients.filter(client=>ids.has(client.id));
    const isWeight=labels===weightLabels;
    const pending=key==="pending";
    const weekly=allowed("weekly");
    const cols=isWeight ? ["Previous week","This week","Change"] :
      pending ? ["Weight","Form due"] : ["Satisfaction",...(weekly ? ["Review & feedback"] : [])];
    const due=fmt(shift(data.weekStart,data.settings.formDay-1));
    return `<div id="monReviewClients" class="mon-stack">
      <div class="mon-bar"><h4>${e(labels[key])} · ${members.length}</h4>
        ${button('data-mon-collapse',"Close","mon-link")}</div>
      ${pageOf(members, slice=>table(
        ["Client / plan",...cols,...(weekly ? ["Check-in"] : [])],
        slice.map(client=>{
          const {c,week}=byId.get(client.id);
          const values=isWeight
            ? [number(client.previousWeight," kg"), number(client.weight," kg"), (client.change>0?"+":"")+number(client.change," kg")]
            : pending ? [number(client.weight," kg"),due] : [number(client.rating,"/5"), ...(weekly ? [writtenFeedback(week)] : [])];
          return [clientName(c),...values,...(weekly ? [edit(c,"weekly",client.completed?"Review":"Check in",data.date,"","mon-link")] : [])];
        })),12)}
    </div>`;
  }
  function weeklyCards(list) {
    const report=metrics.weeklyReview(list,data);
    const {active,meals,foodPercent,reducedKg,averageReduction,rating,satisfactionPercent,groups}=report;
    if(!active) return `<div class="mon-review">${panel(empty("No active clients on this date","Check the date and coach filter."))}</div>`;
    const keys=Object.keys(weightLabels).filter(k=>k!=="baseline"||groups.baseline.length);
    const icon=name=>`<i data-lucide="${name}" aria-hidden="true"></i>`;
    const heading=(symbol,title,detail)=>`<div class="mon-bar"><h3>${icon(symbol)}${title}</h3><small>${detail}</small></div>`;
    const stat=(label,value)=>`<span>${label}</span><strong>${value}</strong>`;
    const disclosure=(key,html,cls)=>{
      if (!groups[key].length) return `<div class="${cls}">${html}</div>`;
      const open=key===ui.reviewGroup;
      return `<button type="button" data-mon-review="${key}" class="${cls}" aria-expanded="${open}">
        ${html}${icon(open?"chevron-up":"chevron-down")}</button>`;
    };
    const pending=groups.pending.length, reviews=groups.review.length, unrated=groups.unrated.length;
    const ratio=n=>n+"/"+active;
    return `<div class="mon-review mon-stack">
      <section class="mon-panel review-food">
        ${heading("camera","01. Daily Food Updates",fmt(data.date))}
        <div class="review-stats">
          ${slots.map((slot,i)=>`<div>${stat(titles[slot],ratio(meals[i]))}</div>`).join("")}
        </div>
        <div class="review-track" aria-hidden="true"><i style="width:${foodPercent??0}%"></i></div>
        <div class="mon-bar review-submission"><span>Overall food update submission</span><b>${number(foodPercent,"%")}</b></div>
      </section>
      <section class="mon-panel review-weight">
        ${heading("scale","02. Client Weight Progress","Compared with last week")}
        <div class="review-stats">
          <div>${stat("Total Weight Reduced This Week",number(reducedKg," kg"))}</div>
          <div>${stat("Average Reduction per Losing Client",number(averageReduction," kg"))}</div>
        </div>
        <div class="review-track" aria-hidden="true">
          ${keys.map(k=>`<i class="review-${k}" style="flex:${groups[k].length}"></i>`).join("")}
        </div>
        <div class="review-legend">
          ${keys.map(k=>disclosure(k,`<i class="review-${k}"></i><span>${weightLabels[k]}</span><b>${groups[k].length}</b>`,"review-row")).join("")}
        </div>
        ${reviewClients(report,list,weightLabels)}
      </section>
      <section class="mon-panel review-satisfaction">
        ${heading("star","03. Weekly Client Satisfaction","Follow up on ratings of 1–3")}
        <div class="review-stats">
          <div>${stat("Satisfaction",number(satisfactionPercent,"%"))}</div>
          <div>${stat("Avg. Rating",number(rating?.toFixed(1),"/5"))}</div>
          ${disclosure("received",stat("Feedback Received",ratio(groups.received.length)),"review-received")}
        </div>
        <div class="review-alerts">
          ${disclosure("pending",icon(pending?"circle-alert":"circle-check")+`<span>${pending} feedback form${pending===1?"":"s"} pending</span>`,"review-row")}
          ${disclosure("review",icon(reviews?"message-circle":"circle-check")+`<span>${reviews} client${reviews===1?" requires":"s require"} satisfaction review</span>`,"review-row")}
          ${unrated?disclosure("unrated",icon("info")+`<span>${unrated} form${unrated===1?"":"s"} without a rating excluded from the average</span>`,"review-row"):""}
        </div>
        ${reviewClients(report,list,formLabels)}
      </section>
    </div>`;
  }
  function reportRows() {
    return ui.coach ? rows.filter(r=>coachKey(r.c)===ui.coach) : rows;
  }
  function report() {
    const list=reportRows(), dates=range(), sum=totals(list,dates), weekly=ui.period==="weekly";
    const period=weekly ? fmt(data.weekStart)+" – "+fmt(data.date) : fmt(data.date);
    const team=allowed("team") ? header("Team performance",period,choices({coach:"By coach",leader:"By team leader"},ui.groupBy,"mon-group")) +
      teamTable(list,dates)+`<p class="mon-caption">Grouped by current assignment. Completion counts ${mealMode()?"feedback on recorded meals":"one feedback update per active client per day"}, including items not due yet. Response time starts with the ${mealMode()?"corresponding":"first"} meal entry. Support is the mean weekly coach support rating.</p>` : "";
    const controls=choices({daily:"Daily",weekly:"Weekly"},ui.period,"mon-period");
    if(ui.tab==="team") return panel(controls+team);
    const exportButtons = ["xlsx","pdf"].map(format=>button(`data-mon-export="${ui.period}" data-format="${format}"`,format==="xlsx"?"Excel":"PDF")).join("");
    const toolbar=`<div class="mon-report-bar">${header(weekly?"Weekly report":"Daily report",period,
      `<div class="mon-actions">${rows.length?coachSelect():""}${controls}${exportButtons}</div>`)}
    </div>`;
    const breakdown=`<div class="mon-tiles">
        ${tile("Active clients",sum.clients)}${tile("Meals logged",sum.meals,{den:sum.days*3})}
        ${tile("Coach feedback",sum.received,{den:sum.expected})}${tile(weekly?"Complete client days":"Complete daily updates",sum.completed,{den:sum.days})}
        ${tile("Weekly weights",sum.weight,{den:sum.clients})}${tile("Weekly forms",sum.form,{den:sum.clients})}
        ${tile("Overdue on selected date",count(list,tests.pending))}${tile("Inactive clients",count(list,tests.inactive))}
      </div>
      <small>Meals include photos and manual logs. Weekly totals are through the selected day.</small>
      ${table(["Date","Active","Morning","Afternoon","Evening","Feedback","All meals + feedback"],
        dates.map(date=>{
          const r=totals(list,[date]);
          return [fmt(date),r.clients,...r.bySlot,`${r.received}/${r.expected}`,r.completed];
        }))}`;
    if (!weekly) return toolbar+panel(breakdown)+(team ? panel(team) : "");
    return toolbar+weeklyCards(list)+`<details class="mon-panel" id="monBreakdown" ${ui.breakdown?"open":""}>
      <summary>Weekly totals and daily breakdown${team?" · Team performance":""}</summary>
      <div class="mon-stack">${breakdown}${team}</div>
    </details>`;
  }
  function settings() {
    const s=data.settings;
    const clock = key=>`<label>${titles[key]}<input required type="time" name="${key}" value="${e(s[key])}"></label>`;
    const weekDay = (key,label)=>`<label>${label}<select name="${key}">${weekdays.map((day,i)=>option(i+1,day,s[key])).join("")}</select></label>`;
    const limit = (key,label)=>`<label>${label}<input type="number" required min="1" max="90" name="${key}" value="${e(s[key])}"></label>`;
    return panel(`<form id="monSettings" class="mon-stack">
      ${header("Reminder schedule","Set deadlines in India Standard Time for all monitored clients.")}
      <div class="mon-fields">${[...slots,"feedback"].map(clock).join("")}</div>
      <div class="mon-fields"><label>Coach feedback frequency<select name="feedbackMode">
        ${option("daily","Once a day",s.feedbackMode)}${option("meal","For each logged meal",s.feedbackMode)}</select></label>
      ${weekDay("weightDay","Weight due")}${weekDay("formDay","Weekly form due")}</div>
      <small>Weekly deadlines use the coach feedback time. The tracking week starts on Monday.</small>
      ${header("Inactivity escalation","Notify the next person when a client has no meal or weekly updates for the selected number of days.")}
      <div class="mon-fields">${limit("leaderAfter","Team leader after (days)")}${limit("adminAfter","Admin after (days)")}</div>
      <div class="mon-actions"><button class="primary-button" type="submit">Save settings</button>
        <span id="monSettingsError" role="alert"></span></div>
    </form>`);
  }
  function reminderLog() {
    const clients = new Map(rows.filter(matches).map(r=>[r.c.id,r.c.name]));
    const events = data.reminderLog?.filter(a=>clients.has(a.clientId))||[];
    const closed=(data.followupHistory||[]).filter(f=>clients.has(f.clientId));
    const notes=closed.length?`<details class="mon-panel"><summary>Follow-up notes (${closed.length})</summary>
      ${table(["Client","Missed date","Followed up (IST)","Recorded by","Staff note"],
        closed.map(f=>[e(clients.get(f.clientId)),fmt(f.date),stamp(f.closed),e(f.byName),e(f.note)||"—"]))}</details>`:"";
    return notes+`<details class="mon-panel"><summary>Recent reminder history (${events.length})</summary>
      <p class="mon-caption">The latest 100 reminders are kept in this view. Entries close when the update arrives, the schedule changes or the day ends.</p>
      ${events.length?table(["Created (IST)","Client","Update","Owner","Closed (IST)"],events.map(a=>[
        stamp(a.createdAt),e(clients.get(a.clientId)),e(a.label),e(a.owner),a.closedAt?stamp(a.closedAt):"Open",
      ])):empty("No reminders recorded yet")}</details>`;
  }
  function noClients() {
    return empty(canManage()?"No clients yet":"No assigned clients",
      data.role==="admin"?"Add a PDC client to start tracking meals, feedback and weekly progress.":
      data.role==="manager"?"A PDC admin can add client records.":"Your assigned clients will appear here.",
      data.role==="admin"?button("data-mon-add","Add first client","primary-button"):"");
  }
  function results() {
    const matching=rows.filter(matches);
    const list = matching.filter(tests[ui.filter]);
    if (ui.changedService && ui.tab==="live") {
      const index=list.findIndex(r=>r.c.id===ui.changedService);
      if (index>=0) ui.page=Math.floor(index/30);
    }
    const renderers={live,pending,food:photos,feedback:feedbackList,weekly:weeklyList};
    const details = {
      pending:"Only overdue items for the selected day are shown.",
      food:"Open a meal to inspect its photo, add a photo or log it manually.",
      feedback:mealMode()?"One review for each logged meal.":"One coach update per day.",
      weekly:`Week of ${fmt(data.weekStart)} · Weight due ${weekdays[data.settings.weightDay-1]} · Form due ${weekdays[data.settings.formDay-1]}`,
    };
    const output = !rows.length?noClients():!list.length?
      empty("No matching clients","Check the selected date, assignment or filters.",button("data-mon-clear","Show all clients")) :
      renderers[ui.tab](list,matching.length);
    const liveSummary = root.querySelector("#monSummaryBody");
    if(liveSummary) liveSummary.innerHTML=summary(matching);
    const preview=ui.tab==="weekly" ? '<a class="mon-preview" href="/weekly-form.html#preview" target="_blank" rel="noopener noreferrer">Preview form ↗</a>' : "";
    root.querySelector("#monResults").innerHTML = liveSummary ? output :
      header(tabs[ui.tab],details[ui.tab],`<div class="mon-actions"><small role="status">${list.length} of ${rows.length} clients</small>${preview}</div>`) + output;
    if (ui.changedService) {
      const action=root.querySelector(`#monResults [data-mon-client="${CSS.escape(ui.changedService)}"]`);
      action?.closest("tr,article")?.scrollIntoView({block:"nearest",behavior:"instant"});
      delete ui.changedService;
    }
    const log = root.querySelector("#monLog");
    if(log) log.innerHTML=reminderLog();
  }
  // Show this optional, read-only guide only alongside the five sample records.
  // Every step uses the same live views, forms and calculations as ordinary clients.
  const demoSteps = [
    ["live","Five sample clients","Choose a coach, then select a count or bar to see the matching clients. Meal totals include manual entries. Photo bars count images only. Overdue lists clients who missed a deadline."],
    ["live","Set up a client","Open Riya’s profile to see her goal. For a new client, assign a staff account and record consent before creating a private check-in link.","Riya’s profile","profile","riya"],
    ["food","Photo and manual entries","Open Riya’s photo to see the time and note. Neha’s manual entry shows a meal that staff recorded without a photo.","Morning photo","meal","riya"],
    ["feedback","Coach feedback","Review Aarav’s meals and select Give feedback. The client can read saved feedback through their private link.","Aarav’s feedback","feedback","aarav"],
    ["weekly","Weight and weekly form","Type a weight and select Save, or use Form link to collect a client’s weight, ratings and review together. Preview form shows a sample without saving.","Neha’s form","weekly","neha"],
    ["progress","Riya’s progress","Each point on the chart shows a weekly weight. Scroll down for meal photos, notes and coach feedback."],
    ["pending","Who needs a call?","Review Mihir and Kavita. Admin alerts appear first, followed by team leader alerts. Look under Earlier follow-ups for unfinished tasks from past days."],
    ["team","Compare coaches","Compare pending reviews, average response times and support ratings. Switch between daily and weekly results."],
    ["reports","Weekly report","Compare this week’s weights with last week’s. Select a count to find missing check-ins or ratings of 1–3. Excel and PDF include individual results."],
    ["settings","Reminder schedule","Set deadlines for meals, coach feedback and weekly updates. Choose when to alert a team leader or admin about inactivity."],
    ["live","Ask PDC AI","Select “Who should I call today?” to see which clients need a follow-up and why. You decide whom to call.","Ask PDC AI","ask"],
  ];
  function demoAvailable() {
    return data.role==="admin" && ["riya","aarav","neha","mihir","kavita"]
      .every(key=>rows.some(r=>r.c.id==="pdc-demo-v1-"+key));
  }
  function demoGuide() {
    const step=demoSteps[ui.demoStep];
    if(!step || !demoAvailable()) return "";
    const [,heading,description,cta]=step;
    return `<aside class="mon-demo" aria-label="Guided tour" tabindex="-1">
      <div class="mon-bar"><h3>${ui.demoStep+1} / ${demoSteps.length} · ${e(heading)}</h3>
      ${button('data-mon-walk="exit"',"Exit tour","mon-link")}</div>
      <p>${e(description)}</p>
      <div class="mon-actions">
        ${ui.demoStep?button('data-mon-walk="back"',"Back"):""}
        ${cta?button('data-mon-walk="open"',cta):""}
        ${button('data-mon-walk="next"',ui.demoStep===demoSteps.length-1?"Finish":"Next","primary-button")}
      </div></aside>`;
  }
  async function walk(action) {
    if(!demoAvailable()) return;
    if(action==="open") {
      const [,,,,type,key]=demoSteps[ui.demoStep];
      if(type==="ask") return window.askPdc(data);
      return window.openCheckin("pdc-demo-v1-"+key,type,data.date,data,type==="meal"?"morning":"");
    }
    // Reopen the sample day when someone runs this walkthrough at a later date.
    if(action==="start" && data.date!=="2026-12-30" && data.today>="2026-12-30") {
      ui.priorDate=ui.selectedDate;
      ui.selectedDate=data.today==="2026-12-30"?"":"2026-12-30";
      await refresh();
      if(!data || !demoAvailable()) return;
    }
    let index=action==="start"?0:action==="exit"?-1:ui.demoStep+(action==="back"?-1:1);
    const target=demoSteps[index];
    if(!target) index=-1;
    ui.demoStep=index;
    ui.client="pdc-demo-v1-riya";
    ui.period=target && ["team","reports"].includes(target[0])?"weekly":"daily";
    ui.groupBy="coach";
    navigate(target?.[0]||"live",true);
    if(!target && Object.hasOwn(ui,"priorDate")) {
      ui.selectedDate=ui.priorDate;
      delete ui.priorDate;
      await refresh();
    }
    const guide=root.querySelector(".mon-demo");
    if(guide) {
      guide.focus({preventScroll:true});
      guide.scrollIntoView({block:"start",behavior:"instant"});
    }
  }
  function render() {
    if (!allowed(ui.tab)) ui.tab="live";
    if (!demoAvailable()) ui.demoStep=-1;
    const total = rows.reduce((n,r)=>n+r.c.alerts.length,0)+(data.followups?.length||0);
    const top=`<div class="mon-bar mon-top"><div class="mon-actions"><h2>Client monitoring</h2>
        ${data.today!==data.date?button('data-mon-today title="Return to today"',"Today","mon-link"):""}</div>
      <div class="mon-actions mon-toolbar">
        <input type="date" id="monDate" aria-label="Monitoring date" title="Monitoring date (IST)" max="${e(data.today)}" value="${e(data.date)}">
        <button class="ghost-button" type="button" data-mon-refresh title="Refresh" aria-label="Refresh">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 0 1 15.4-6.4L21 8M21 3v5h-5M21 12A9 9 0 0 1 5.6 18.4L3 16M3 21v-5h5"/>
          </svg>
        </button>
        ${ui.demoStep===-1 && demoAvailable() ? button('data-mon-walk="start" title="Start the guided tour"',"Demo"):""}
        ${allowed("ai") ? button("data-mon-ai","Ask PDC AI","primary-button") : ""}
      </div></div>`;
    const menu = `<nav class="mon-tabs" aria-label="Monitoring tools">${Object.entries(tabs).filter(([key])=>
      allowed(key)).map(([key,title])=>
      `<button type="button" data-mon-tab="${key}" aria-pressed="${ui.tab===key}" title="${title}">
        ${compactTabs[key]?`<span class="mon-full-name">${title}</span><span class="mon-short-name">${compactTabs[key]}</span>`:title}${key==="pending" && total?`<span class="mon-badge">${total}</span>`:""}</button>`).join("")}</nav>`;
    const isList=["live","pending","food","feedback","weekly"].includes(ui.tab);
    const content = isList ?
      (ui.tab==="live"?`<section id="monSummary" class="mon-panel" aria-labelledby="monSummaryTitle">
        <div class="mon-bar"><h3 id="monSummaryTitle">Client Dashboard</h3>${rows.length?coachSelect():""}</div>
        <div id="monSummaryBody"></div></section>`:"")+
      (ui.tab==="pending"?'<div id="monitorReminders"></div>':"")+
      panel((rows.length ? tools():"")+'<div id="monResults" class="mon-stack"></div>')+
      (ui.tab==="pending"?'<div id="monLog"></div>':"")
      : ui.tab==="settings" ? settings() :
      ui.tab==="progress" ? (rows.length?progress():panel(noClients())) : report();
    root.innerHTML=`<div class="mon-stack">${top}${menu}${demoGuide()}${content}</div>`;
    if(isList) results();
    const review=root.querySelector(".mon-review");
    if(review) {
      window.lucide?.createIcons({root:review});
      root.querySelector("#monBreakdown").addEventListener("toggle",ev=>{ui.breakdown=ev.target.open;});
    }
    const reminderControl = root.querySelector("#monitorReminders");
    if(reminderControl) window.mountReminders?.(reminderControl,{});
  }
  async function refresh() {
    const id=++request;
    const query=new URLSearchParams({days:String(ui.days)});
    if(ui.selectedDate) query.set("date",ui.selectedDate);
    if(!data) root.innerHTML='<p role="status">Loading client updates…</p>';
    root.setAttribute("aria-busy","true");
    try {
      const [snapshot,lib]=await Promise.all([api("/api/monitor?"+query),import("./monitor-metrics.js")]);
      metrics=lib;
      shift=lib.shift;
      if(id!==request) return;
      if(data?.date !== snapshot.date) weightDrafts.clear();
      data=snapshot;
      for (const c of data.clients) {
        c.weightSummary??=metrics.weightSummary(c,data.date);
        if (!c.active) weightDrafts.delete(c.id);
      }
      people=new Map(data.users.map(user=>[user.id,user]));
      rows=buildRows(data);
      filterNames.inactive=`Inactive for ${data.settings.adminAfter}+ days`;
      if(ui.coach && !rows.some(r=>coachKey(r.c)===ui.coach)) ui.coach="";
      render();
      return data;
    } catch(error) {
      if(id!==request) return;
      data=null;
      rows=[];
      people=null;
      root.innerHTML=panel(empty("Unable to load monitoring",error.message,button("data-mon-today","Retry for today")));
      throw error;
    } finally {
      if(id===request) root.removeAttribute("aria-busy");
    }
  }
  function setFilter(value) {
    ui.filter=value; ui.page=0;
    const filter=root.querySelector("#monFilter");
    if(filter) filter.value=ui.filter;
    results();
  }
  function navigate(tab,inTour=false,keepScope=false) {
    if (!allowed(tab)) return;
    if(tab!=="weekly") weightDrafts.clear();
    if(!inTour) {ui.demoStep=-1;delete ui.priorDate;}
    ui.tab=tab;ui.priorPage=0;ui.reviewGroup="";ui.breakdown=false;
    ui.page=0;
    if(!keepScope) {ui.query="";ui.coach="";}
    ui.filter=tab==="live"?"tracked":"active";
    render();
    root.querySelector(`.mon-tabs [data-mon-tab="${tab}"]`)?.focus({preventScroll:true});
    if(root.getBoundingClientRect().top<0) root.scrollIntoView({block:"start",behavior:"instant"});
  }
  root.addEventListener("input",ev=>{
    const form=ev.target.closest(".mon-weight-edit");
    if(form) {
      const {clientId,expected}=form.dataset;
      const value=ev.target.value;
      const changed=value!=="" && (expected==="" || Number(value)!==Number(expected));
      if(changed) weightDrafts.set(clientId,{value,original:expected});
      else weightDrafts.delete(clientId);
      form.querySelector("button").hidden=!changed;
      return;
    }
    if(ev.target.id==="monSearch") {
      ui.query=ev.target.value;
      ui.page=0;
      results();
    }
  });
  root.addEventListener("change",ev=>{
    if(ev.target.closest(".mon-weight-edit")) return;
    const {id,value}=ev.target;
    ui.page=0;
    if(id==="monDate" && data) {
      if(!value || !ev.target.checkValidity()) {ev.target.value=data.date;return;}
      ui.demoStep=-1;delete ui.priorDate;
      ui.selectedDate=value===data.today?"":value;ui.reviewGroup="";
      refresh().catch(err=>showToast(err.message));
    }
    if(id==="monCoach") {
      ui.coach=value;
      if(ui.tab==="reports") {ui.reviewGroup="";render();}
      else results();
    }
    if(id==="monFilter") setFilter(value);
    if(id==="monClient") {ui.client=value;ui.demoStep=-1;render();}
  });
  root.addEventListener("click",async ev=>{
    const b=ev.target.closest("button");
    if(!b||b.type==="submit"||b.disabled) return;
    const d=b.dataset;
    try {
      if(d.monWalk) return await walk(d.monWalk);
      if("monToday" in d || "monRefresh" in d) {
        if("monToday" in d) {ui.selectedDate="";ui.demoStep=-1;delete ui.priorDate;}
        if("monRefresh" in d && weightDrafts.size) {
          if(!confirm("Discard unsaved weights and reload this week's entries?")) return;
          weightDrafts.clear();
        }
        await refresh();
      } else if(d.monTab) navigate(d.monTab);
      else if("monWeekly" in d) {ui.period="weekly";ui.query="";navigate("reports",false,true);}
      else if(d.monReview || "monCollapse" in d) {
        const key=d.monReview || ui.reviewGroup;
        ui.reviewGroup=key===ui.reviewGroup?"":key;
        ui.page=0;
        render();
        root.querySelector(`[data-mon-review="${key}"]`)?.focus({preventScroll:true});
        root.querySelector("#monReviewClients")?.scrollIntoView({block:"nearest"});
      }
      else if("monOverdue" in d) navigate("pending",false,true);
      else if(d.monFilter) {
        setFilter(d.monFilter);
        const first=root.querySelector("#monResults .mon-matrix tbody tr, #monResults .mon-empty");
        root.querySelector(`[data-mon-filter="${d.monFilter}"]`)?.focus({preventScroll:true});
        first?.scrollIntoView({block:"nearest",inline:"nearest"});
      }
      else if(d.monMeetings && canView("meetings")) window.openClientMeetings(d.monMeetings,d.date);
      else if(d.monClient) {ui.client=d.monClient;navigate("progress");}
      else if(d.monStart && canManage()) window.openCheckin(d.monStart,"profile",data.date,data,"startWeight");
      else if(d.monEdit && canEdit(d.monEdit)) window.openCheckin(d.clientId,d.monEdit,d.date,data,d.slot);
      else if("monAdd" in d) openNewClient();
      else if("monClear" in d) {ui.query="";ui.coach="";ui.filter="all";ui.page=0;render();}
      else if(d.monPrior) {ui.priorPage+=Number(d.monPrior);render();}
      else if(d.monPage) {ui.page+=Number(d.monPage);render();}
      else if(d.monDays) {ui.days=Number(d.monDays);ui.page=0;await refresh();}
      else if(d.monPeriod) {ui.period=d.monPeriod;ui.reviewGroup="";ui.page=0;render();}
      else if(d.monGroup) {ui.groupBy=d.monGroup;render();}
      else if("monAi" in d && allowed("ai")) await window.askPdc(data);
      else if(d.monExport && allowed("reports")) {
        b.disabled=true;
        try { await window.exportMonitor({...data,clients:reportRows().map(r=>r.c)},d.monExport,d.format); }
        finally { b.disabled=false; }
      }
    } catch(error) { showToast(error.message); }
  });
  root.addEventListener("submit",async ev=>{
    if(ev.target.matches(".mon-weight-edit")) {
      ev.preventDefault();
      const form=ev.target;
      const {clientId,date,expected}=form.dataset;
      const input=form.elements.weight, save=form.querySelector("button");
      if(save.disabled || save.hidden) return;
      save.disabled=input.readOnly=true;
      try {
        await api("/api/monitor/weekly",{method:"POST",body:JSON.stringify({
          clientId,date,weight:input.valueAsNumber,expectedWeight:expected===""?null:Number(expected),
        })});
        weightDrafts.delete(clientId);
        await refresh();
        showToast("Weight saved.");
      } catch(err) {showToast(err.message);}
      finally {save.disabled=input.readOnly=false;}
      return;
    }
    if(ev.target.matches(".mon-resolve")) {
      ev.preventDefault();
      const form=ev.target;
      if(form.querySelector("button").disabled) return;
      form.querySelector("button").disabled=true;
      try {
        await api("/api/monitor/followup",{method:"POST",body:JSON.stringify({
          clientId:form.dataset.clientId,date:form.dataset.date,note:form.elements.note.value.trim(),
        })});
        await refresh();
        showToast("Follow-up recorded.");
      } catch(err) {showToast(err.message);}
      finally {form.querySelector("button").disabled=false;}
      return;
    }
    if(ev.target.id!=="monSettings") return;
    ev.preventDefault();
    const form=ev.target;
    const submit=form.querySelector('[type="submit"]');
    if(submit.disabled) return;
    const fields=Object.fromEntries(new FormData(form));
    for(const key of ["leaderAfter","adminAfter","weightDay","formDay"]) fields[key]=Number(fields[key]);
    submit.disabled=true;
    try {
      await api("/api/monitor/settings",{method:"POST",body:JSON.stringify(fields)});
      await refresh();
      showToast("Monitoring settings saved.");
    } catch(err) {
      const status=form.querySelector("#monSettingsError");
      if(status?.isConnected) status.textContent=err.message;
      else showToast(err.message);
    } finally { submit.disabled=false; }
  });
  window.monitorRefresh=refresh;
  window.addEventListener("pdc:service",({detail})=>{
    weightDrafts.delete(detail.clientId);
    if (["live","food","feedback","weekly"].includes(ui.tab)) {
      ui.filter="tracked";
      ui.changedService=detail.clientId;
    }
    // The following CRM refresh replaces these controls with the committed state.
    for (const el of root.querySelectorAll(`[data-client-id="${CSS.escape(detail.clientId)}"]`))
      el.inert=true;
  });
  window.monitorReset=()=>{
    weightDrafts.clear();
    request++; data=null; rows=[]; people=null; ui=defaults();
    root.removeAttribute("aria-busy");root.replaceChildren();
  };
  window.setInterval(()=>{
    if(!data || document.hidden || !root.classList.contains("active") ||
       root.hasAttribute("aria-busy") || ui.tab==="settings" || ui.selectedDate ||
       document.querySelector("dialog[open]") || root.querySelector("input:focus, select:focus, details[open]")) return;
    refresh().catch(err=>showToast(err.message));
  },60000);
})();
