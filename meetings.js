(() => {
  const page = document.querySelector("#view-meetings"), dialog = document.querySelector("#mtDialog");
  const e = escapeHtml, icons = () => window.lucide?.createIcons();
  const icon = name => `<i data-lucide="${name}" aria-hidden="true"></i>`;
  const post = (path,data) => api("/api/meetings/" + path,{method:"POST",body:JSON.stringify(data)});
  const showDate = (date,opts = {day:"numeric",month:"short"}) =>
    new Date(date).toLocaleDateString("en-GB",{timeZone:"UTC", ...opts});
  const iso = d => d.toISOString().slice(0,10);
  const monthStart = (date, delta = 0) => {
    const d = new Date(date.slice(0,7) + "-01");
    d.setUTCMonth(d.getUTCMonth() + delta);
    return iso(d);
  };
  const niceTime = value => {
    if (!value) return "";
    const [h,m] = value.split(":");
    return (+h%12 || 12) + ":" + m + (+h>=12 ? " pm" : " am");
  };
  const state = m => m.status === "Pending" ? (m.time ? "Booked" : "Planned") : m.status;
  const byId = id => roster.find(c=>c.id===id);
  const hasSlot = c => c.editable && c.meetings.some(m=>m.status==="Pending" && !m.google?.otherOwner);
  const held = c => ["Paused","Stopped"].includes(c.status);
  const firstOpen = c => c.meetings.findIndex(m=>m.status === "Pending" && !m.time);
  const nextSlot = c => firstOpen(c)>=0 ? firstOpen(c) : Math.max(0,c.meetings.findIndex(m=>m.status === "Pending"));
  const slotText = (c,i) => "Meeting " + (i+1) + " of " + c.meetings.length;
  let roster = [], google, today, selected = "", filter = "", requestId = 0, actionDate = false;
  window.meetingsReset = () => {
    ++requestId;
    roster = [];
    google = today = null;
    selected = filter = "";
    actionDate = false;
    dialog.close();
    dialog.replaceChildren();
    page.replaceChildren();
  };
  window.openClientMeetings = (id = "", date = "") => {
    if (!canView("meetings")) return;
    filter = id;
    selected = date;
    actionDate = false;
    if (page.classList.contains("active")) load();
    else switchView("view-meetings");
  };
  window.addEventListener("pdc:view", ({detail}) => {
    if (detail === "view-meetings") load();
    else {
      ++requestId;
      dialog.close();
    }
  });
  async function load() {
    if (!canView("meetings")) return;
    const seq = ++requestId;
    if (!dialog.open) page.innerHTML = '<p role="status">Loading meetings…</p>';
    try {
      const [data,accounts] = await Promise.all([api("/api/meetings"), api("/api/meetings/google")]);
      if (seq !== requestId) return;
      google = accounts;
      today = data.today;
      roster = data.clients;
      if (!byId(filter)) filter = "";
      selected ||= today;
      draw();
      const result = new URLSearchParams(location.search).get("calendar");
      if (result) {
        history.replaceState(null,"",location.pathname + location.hash);
        googlePanel(result === "connected" ? "Google connected. Choose a calendar to finish setup." :
          "Google connection was not completed. Try again.");
      }
    } catch (err) {
      if (seq === requestId) page.innerHTML = `<p role="alert">${e(err.message)} <button class="ghost-button" data-mt="refresh">Retry</button></p>`;
    }
  }
  function options(rows, chosen) {
    return rows.map(([value,text]) => `<option value="${e(value)}"${String(value)===String(chosen)?" selected":""}>${e(text)}</option>`).join("");
  }
  function entry({c,m,slot}, plan = false) {
    const failed = m.google && !m.google.otherOwner && m.google.syncStatus !== "synced";
    const locked = m.google?.otherOwner || (!c.editable && !m.google);
    const desc = [showDate(m.date),niceTime(m.time),plan ? "" : "Meeting " + (slot+1) + "/" + c.meetings.length].filter(Boolean).join(" · ");
    return `<button type="button" class="mt-entry${m.date===selected?" mt-focus":""}" data-mt="edit"
      data-client="${e(c.id)}" data-slot="${slot}" ${locked?"disabled":""}>
      <span><b>${plan ? "Meeting " + (slot+1) : e(c.name)}</b><small>${e(desc)}</small>
      ${failed ? '<small class="mt-error">Google sync needs attention</small>' :
        m.google ? '<small>'+(m.google.otherOwner?"Linked by another user":"Google Calendar ✓")+'</small>' : ""}</span>
      <span class="mt-badge mt-${state(m)}">${state(m)}</span>${locked ? "" : icon("chevron-right")}</button>`;
  }
  function agenda(all,person,day) {
    if (person) {
      const done = person.meetings.filter(m=>m.status==="Done").length, n = person.meetings.length;
      return `<div class="mt-agenda-title"><h3>${e(person.name)}</h3>
        <p>${done}/${n} meetings done · ${n-done} left</p>
        <div class="mt-track">${person.meetings.map(m=>`<span class="mt-${state(m)}"></span>`).join("")}</div>
        ${!person.editable ? `<p class="mt-error">${held(person) ? "Service "+person.status.toLowerCase() : "Inactive plan"} · Scheduling off</p>` : ""}
        </div><div class="mt-list">${all.map(x=>entry(x,true)).join("") || '<p>Set the plan start date in Clients.</p>'}</div>`;
    }
    const upcoming = all.filter(x=>x.c.editable && x.m.status==="Pending" && x.m.date>selected);
    const attention = all.filter(({m})=>m.google && !m.google.otherOwner && m.google.syncStatus!=="synced" && m.date!==selected);
    return `<div class="mt-agenda-title"><h3>${showDate(selected,{weekday:"short",month:"short",day:"numeric"})}${selected===today ? ' · Today' : ''}</h3>
      <p>${day.length ? day.length + (day.length===1?" meeting":" meetings") : "No meetings on this date"}</p></div>
      <div class="mt-list">${day.map(x=>entry(x)).join("")}
      ${attention.length ? '<h4>Check Google sync</h4>'+attention.map(x=>entry(x)).join("") : ""}
      ${upcoming.length ? '<h4>Up next</h4>'+upcoming.slice(0,8).map(x=>entry(x)).join("") : ""}
      ${!day.length && !upcoming.length && !attention.length ? '<p>Select a client to see their full meeting plan.</p>' : ""}</div>`;
  }
  function draw() {
    const person = byId(filter);
    const all = (person ? [person] : roster).flatMap(c=>c.meetings.map((m,slot)=>({c,m,slot})));
    if (!person) all.sort((a,b)=>(a.m.date+(a.m.time || "24:00")).localeCompare(b.m.date+(b.m.time || "24:00")));
    const byDay = new Map(), month = monthStart(selected), next = monthStart(month,1);
    const counts = {Planned:0,Booked:0,Done:0,Missed:0};
    for (const row of all) {
      const {c,m} = row;
      if (held(c) && m.status==="Pending") continue;
      if (!byDay.has(m.date)) byDay.set(m.date,[]);
      byDay.get(m.date).push(row);
      if (m.date>=month && m.date<next) counts[state(m)]++;
    }
    const first = new Date(month), offset = (first.getUTCDay()+6)%7;
    const cells = Math.ceil((offset+(Date.parse(next)-first)/86400000)/7)*7;
    const monthName = showDate(month,{year:"numeric",month:"long"});
    const isConnected = google.connections.some(c=>c.calendarId);
    const slots = person ? hasSlot(person) : roster.some(hasSlot);
    const cell = (_,i) => {
      const date = iso(new Date(+first + (i-offset)*86400000));
      const items = byDay.get(date) || [];
      const aria = showDate(date,{weekday:"long",day:"numeric",month:"long",year:"numeric"}) + " · " +
        (items.length ? items.map(({c,m})=>c.name + " " + state(m)+" "+niceTime(m.time)).join(", ") : "No meetings");
      return `<button type="button" data-mt="day" data-date="${date}" aria-label="${e(aria)}"
        aria-pressed="${date===selected}" ${date===today?'aria-current="date"':""}
        class="mt-day${date<month || date>=next ? " mt-out" : ""}">
        <span class="mt-number">${+date.slice(8)}</span>
        <span class="mt-chips">${items.slice(0,2).map(({c,m,slot})=>`<span class="mt-chip mt-${state(m)}" title="${e(c.name)} · ${slotText(c,slot)} · ${state(m)}">${m.time ? e(m.time)+" " : ""}${person ? (m.time ? "· #" : "Meeting ")+(slot+1) : e(c.name.replace(/\s*\(Demo\)$/i,""))}</span>`).join("")}
        ${items.length>2 ? '<span class="mt-more">+'+(items.length-2)+'</span>' : ""}</span></button>`;
    };
    page.innerHTML = `<div class="mt-heading">
      <h2>Meetings</h2>
      <select id="mtClient" aria-label="Filter by client"><option value="">All clients</option>
        ${options(roster.map(c=>[c.id,c.name+(held(c)?" · "+c.status:"")]),filter)}</select>
      <button class="ghost-button" data-mt="google">${icon("calendar-sync")}Google Calendar${isConnected?' <span class="mt-connected" title="Connected"></span>':""}</button>
      <button class="primary-button" data-mt="schedule" ${slots?"":"disabled"}>${icon("plus")}Schedule meeting</button>
      </div>
      <div class="mt-layout">
      <section class="mt-calendar" aria-label="Meeting calendar">
        <div class="mt-toolbar">
          <button data-mt="prev" aria-label="Previous month">${icon("chevron-left")}</button>
          <label class="mt-month">${monthName}<input type="month" aria-label="Choose month" value="${month.slice(0,7)}"></label>
          <button data-mt="next" aria-label="Next month">${icon("chevron-right")}</button>
          <button data-mt="today">Today</button>
          <span>IST</span>
        </div>
        <div class="mt-grid">
          ${["Mon","Tue","Wed","Thu","Fri","Sat","Sun"].map(d=>'<div class="mt-weekday">'+d+'</div>').join("")}
          ${Array.from({length:cells},cell).join("")}
        </div>
        <div class="mt-legend">${Object.entries(counts).map(([k,n])=>`<span class="mt-${k}">${k} <b>${n}</b></span>`).join("")}</div>
      </section>
      <section class="mt-agenda" aria-label="Meeting list">${agenda(all,person,byDay.get(selected)||[])}</section>
      </div>`;
    icons();
  }

  function modal(title,content) {
    dialog.innerHTML = `<div class="mt-dialog-head"><h3 id="mtDialogTitle">${e(title)}</h3>
      <button type="button" data-mt="close" aria-label="Close">${icon("x")}</button></div>
      ${content}<p class="mt-error" role="alert"></p>`;
    if (!dialog.open) dialog.showModal();
    icons();
  }
  const closeButton = '<button class="ghost-button" type="button" data-mt="close">Close</button>';
  const working = async (control, fn) => {
    const id = currentUser?.id;
    control.disabled = true;
    try { await fn(); }
    catch (err) {
      if (!id || currentUser?.id !== id) return;
      if (dialog.open) dialog.querySelector('[role="alert"]').textContent = err.message;
      else showToast(err.message);
    } finally {control.disabled = false;}
  };
  async function saveBooking(action, c, slot, fields = {}) {
    const id = currentUser?.id;
    const result = await post(action,{ clientId:c.id, revision:c.revision, slot, ...fields });
    if (currentUser?.id !== id) return;
    if (fields.date) selected = fields.date;
    actionDate = false;
    await load();
    dialog.close();
    const message = action==="clear" ? "Time cleared. The meeting is still planned." :
      action==="unlink" ? "Google event removed. PDC booking kept." : "Meeting saved.";
    showToast(result.syncStatus === "failed" ? "Saved in PDC. Google sync failed. Open the meeting to retry." :
      message + (result.syncStatus==="synced" && action!=="unlink" ? " Google Calendar updated." : ""));
    // Refresh the shared client revision for History, Overview, and later edits.
    await window.crmRefresh();
  }

  function booking(person, index) {
    const editing = Number.isInteger(index);
    const eligible = roster.filter(hasSlot);
    const c = person || eligible.find(c=>firstOpen(c)>=0) || eligible[0];
    if (!c) return showToast("Add an active client with a plan first.");
    const m = editing && c.meetings[index];
    if (m && m.google?.otherOwner) return;
    modal(editing ? "Meeting details" : "Schedule meeting",
      `<form id="mtForm">
      <label>Client<select name="clientId" ${editing?"disabled":""}>${options((editing?[c]:eligible).map(p=>[p.id,p.name]),c.id)}</select></label>
      <label>Monthly meeting<select name="slot" ${editing?"disabled":""}></select></label>
      <div id="mtFields"></div>
      </form>`);
    const form = dialog.querySelector("form"), {clientId,slot} = form.elements;
    function chooseMeeting() {
      const client = byId(clientId.value);
      const n = Number(slot.value);
      const item = client.meetings[n], g = item.google;
      const date = !editing && actionDate ? selected : item.date;
      const retry = g && g.syncStatus !== "synced";
      const inactive = !client.editable || g?.otherOwner || g?.cancelled;
      const synced = google.connections.filter(x=>x.calendarId).map(x=>[x.id,x.label+" · "+x.calendarName]);
      const calendars = [["","PDC only"],...synced];
      const title = g ? "Save changes" : "Save meeting";
      const msg = g?.otherOwner ? "The calendar owner manages this booking." :
        g?.cancelled ? "Retry removing the old Google event before booking again." :
        !client.editable ? "Scheduling is closed for this plan." : "";
      form.querySelector("#mtFields").innerHTML = `
        <div class="mt-dates">${client.meetings.filter(x=>x.status==="Done").length}/${client.meetings.length} done ·
          ${formatDate(client.startDate)} – ${formatDate(client.endDate)}</div>
        <div class="mt-form-row">
          <label>Date<input required type="date" name="date" min="${e(client.startDate)}" max="${e(client.endDate)}" value="${e(date)}"></label>
          <label>Time (IST)<input required type="time" name="time" value="${e(item.time || "10:00")}"></label>
          <label>Minutes<input type="number" name="duration" value="${e(item.duration)}" required min="5" max="240"></label>
        </div>
        <div class="mt-form-row mt-pair">
          <label>Status<select name="status">${options([["Pending","Pending"],["Done","Done"],["Missed","Missed"]],item.status)}</select></label>
          <label>Calendar<select name="connectionId" ${g?"disabled":""}>${options(calendars,g?.connectionId || "")}</select></label>
        </div>
        <p id="mtNotice"></p>
        ${msg ? `<p class="mt-error">${msg}</p>` : ""}
        ${retry && !g.otherOwner ? '<p class="mt-error">Google sync incomplete. Your PDC record is saved.</p>':""}
        <div class="mt-secondary">
          ${item.time && !g && client.editable && item.status==="Pending" ?
            `<a href="${e(googleDraft(n,item))}" rel="noreferrer" target="_blank" title="Copy the saved time into a new Google event without client details">Add to Google Calendar ↗</a>` : ""}
          ${item.time && !g?.otherOwner ? '<button type="button" data-mt="ics">Download .ics</button>' : ""}
          ${g?.googleUrl && /^https:\/\/(?:calendar|www)\.google\.com\//.test(g.googleUrl) ? `<a href="${e(g.googleUrl)}" target="_blank" rel="noreferrer">Open in Google</a>` : ""}
          ${retry && !g.otherOwner && (client.editable || g.cancelled) ? '<button type="button" data-mt="retry">Retry sync</button>' : ""}
          ${g && !g.otherOwner && !g.cancelled ? '<button type="button" data-mt="unlink">Remove Google event</button>' : ""}
          ${!inactive && item.time && item.status==="Pending" ? '<button type="button" data-mt="clear">Clear booking</button>' : ""}
        </div>
        <div class="mt-footer">${closeButton}${inactive ? "" : '<button type="submit" class="primary-button">'+title+'</button>'}</div>`;
      if (inactive) form.querySelectorAll("#mtFields input,#mtFields select").forEach(x=>x.disabled=true);
      function notice() {
        const external = Boolean(form.elements.connectionId.value);
        form.querySelector("#mtNotice").textContent = external ?
          "The event title includes the client name. Only the title and times go to Google. No invitations are sent." :
          item.time && !g && item.status==="Pending" ? "Add to Google Calendar opens a one-time draft with the saved time. No client details are included." :
          "Saved in PDC. A pending meeting with a time appears as Booked.";
        const submit = form.querySelector("[type=submit]");
        if (submit) submit.textContent = external ? "Save & sync" : title;
      }
      notice();
      form.elements.connectionId.onchange = notice;
      form.querySelector(".mt-secondary").onclick = ev => {
        const button = ev.target.closest("button");
        if (!button) return;
        const a = button.dataset.mt;
        if (a==="ics") return download(client,n,item);
        if (a==="unlink" && !confirm("Remove this event from Google Calendar and keep the booking in PDC?")) return;
        if (a==="clear" && !confirm("Clear the booked time"+(g?" and remove the Google event":"")+"? The monthly meeting stays in the plan.")) return;
        working(button,()=>saveBooking(a,client,n));
      };
      form.onsubmit = ev => {
        ev.preventDefault();
        if (inactive) return;
        const f = form.elements;
        working(ev.submitter,()=>saveBooking("save",client,n,{
          date:f.date.value,time:f.time.value,duration:Number(f.duration.value),
          status:f.status.value,connectionId:f.connectionId.value,
        }));
      };
    }
    function chooseClient() {
      const client = byId(clientId.value);
      const preferred = actionDate ? client.meetings.findIndex(m=>m.date===selected && m.status==="Pending") : -1;
      const chosen = editing ? index : preferred>=0 ? preferred : nextSlot(client);
      slot.innerHTML = options(client.meetings.map((m,i)=>[i,slotText(client,i)+" · "+formatDate(m.date)+" · "+state(m)]),chosen);
      chooseMeeting();
    }
    clientId.onchange = chooseClient;
    slot.onchange = chooseMeeting;
    chooseClient();
  }

  const stamp = d => new Date(d).toISOString().replace(/[-:]/g,"").slice(0,15)+"Z";
  function googleDraft(slot,m) {
    const start = Date.parse(m.date+"T"+m.time+":00+05:30");
    const params = new URLSearchParams({ action:"TEMPLATE", text:"PDC meeting "+(slot+1),
      dates:stamp(start)+"/"+stamp(start+m.duration*60000),stz:"Asia/Kolkata",etz:"Asia/Kolkata" });
    return "https://calendar.google.com/calendar/r/eventedit?"+params;
  }
  function download(c,slot,m) {
    const start = Date.parse(m.date+"T"+m.time+":00+05:30");
    const lines = ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//PDC//Client Meetings//EN",
      "BEGIN:VEVENT","UID:"+encodeURIComponent(c.id)+"-"+slot+"@pdc.local","DTSTAMP:"+stamp(Date.now()),
      "DTSTART:"+stamp(start),"DTEND:"+stamp(start+m.duration*60000),"CLASS:PRIVATE",
      "SUMMARY:PDC meeting "+(slot+1)+" - "+c.name.replace(/[\r\n]+/g," ").replace(/[\\,;]/g,"\\$&"),
      "END:VEVENT","END:VCALENDAR",""];
    const url = URL.createObjectURL(new Blob([lines.join("\r\n")],{type:"text/calendar;charset=utf-8"}));
    const a = document.createElement("a");
    a.href = url;
    a.download = "PDC-"+m.date+".ics";
    a.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }

  function googlePanel(message="") {
    const action = (a,t,id="") => `<button type="button" class="ghost-button" data-mt="${a}" data-id="${e(id)}">${t}</button>`;
    modal("Google Calendar",`
      ${message ? '<p class="mt-dates">'+e(message)+'</p>' : ""}
      <p>Choose a calendar for each booking. Updates go from PDC to Google. Changes made in Google stay there.</p>
      ${google.configured ? google.connections.map(c=>`<div class="mt-connection">
        <b>${e(c.label)} · ${e(c.calendarName || "No calendar selected")}</b>
        <div>${action("select","Choose calendar",c.id)}${action("connect","Reconnect",c.id)}${action("disconnect","Disconnect",c.id)}</div>
        </div>`).join("") :
        `<h4>One-time server setup required</h4>
          <p>Scheduling in PDC is ready. To sync directly, enable Google Calendar API and register a web OAuth client in
          <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">Google Cloud</a> with this callback.</p>
          <code>${e(location.origin)}/api/calendar/callback</code>
          <p>Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI and GOOGLE_CALENDAR_ENCRYPTION_KEY on the server, then restart PDC.</p>
          <p>For a one-time event, open a booked meeting and choose <b>Add to Google Calendar</b> or <b>Download .ics</b>.</p>`}
      <div class="mt-footer">${closeButton}${google.configured ? '<button class="primary-button" data-mt="connect">Connect Google account</button>' : ""}</div>`);
  }
  async function connection(action,id) {
    if (action==="disconnect") {
      if (!confirm("Disconnect this Google account from PDC?")) return;
      await post("google/disconnect",{connectionId:id});
      await load();
      return googlePanel("Calendar disconnected.");
    }
    const c = google.connections.find(x=>x.id===id);
    const connecting = action==="connect";
    let content;
    if (connecting) content = `<label>Connection name<input required maxlength="100" name="label" value="${e(c?.label || "PDC meetings")}"></label><p>Sign in to Google and choose a calendar you can edit. Each synced event includes the client name and times.</p>`;
    else {
      const {calendars} = await post("google/calendars",{connectionId:id});
      if (!calendars.length) throw new Error("No writable calendar found in this account.");
      content = `<label>Google Calendar<select name="calendarId">${options(calendars.map(c=>[c.id,c.name]),c.calendarId)}</select></label>`;
    }
    modal(connecting ? "Connect Google account" : "Choose calendar", `<form>${content}<div class="mt-footer">${closeButton}
      <button type="submit" class="primary-button">${connecting?"Continue to Google":"Save calendar"}</button></div></form>`);
    dialog.querySelector("form").onsubmit = ev => {
      ev.preventDefault();
      const fields = Object.fromEntries(new FormData(ev.target));
      working(ev.submitter,async()=>{
        const r = await post("google/"+action,{connectionId:id||undefined,...fields});
        if (connecting) return location.assign(r.authorizationUrl);
        await load();
        googlePanel("Calendar selected.");
      });
    };
  }
  dialog.addEventListener("click",ev=>{
    const t = ev.target.closest("[data-mt]");
    if (!t) return;
    const {mt,id} = t.dataset;
    if (mt==="close") dialog.close();
    if (["select","connect","disconnect"].includes(mt)) working(t,()=>connection(mt,id));
  });
  page.addEventListener("change",ev=>{
    if (ev.target.id==="mtClient") {
      filter = ev.target.value;
      const client = byId(filter);
      if (client?.meetings.length) {
        const choices = client.meetings.map(m=>m.date).sort();
        selected = choices.find(d=>d>=today) || choices.at(-1);
      }
      actionDate = false;
    } else if (ev.target.type==="month" && ev.target.value) {
      selected = ev.target.value+"-01";
      actionDate = false;
    } else return;
    draw();
  });
  page.addEventListener("click",ev=>{
    const t = ev.target.closest("[data-mt]");
    if (!t) return;
    const {mt,date,client,slot} = t.dataset;
    if (mt==="refresh") return load();
    if (mt==="google") return googlePanel();
    if (mt==="schedule") return booking(byId(filter));
    if (mt==="edit") return booking(byId(client),Number(slot));
    if (mt==="day") selected = date;
    if (mt==="prev" || mt==="next") selected = monthStart(selected,mt==="next"?1:-1);
    if (mt==="today") selected = today;
    actionDate = mt==="day" || mt==="today";
    draw();
    const active = page.querySelector('[data-date="'+selected+'"]');
    if (mt==="day") active?.focus({preventScroll:true});
  });
})();
