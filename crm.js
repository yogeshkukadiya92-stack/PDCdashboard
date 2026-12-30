/* Sales CRM UI. All authoritative data and permissions are enforced by server.js. */
(() => {
  const salesView = {};
  let salesOverview, selectSalesGroup, selectedLeadIds, monthLeadIds, leadIndex, selectedReportCell;
  let demoData, demoReports, reportRevision = 0;
  let state = {
      users: [],
      leads: [],
      calls: [],
      sales: [],
      clients: [],
      audit: [],
      services: [],
      activities: [],
    },
    reports = [],
    analytics = null,
    reportTab = "salespeople",
    refreshing = false;
  const stages = [
    "New",
    "Contact Attempted",
    "Connected",
    "Interested",
    "Proposal Sent",
    "Purchased",
    "Not Interested",
    "Deferred",
    "Invalid Number",
  ];
  const sources = [
    "Instagram",
    "WhatsApp",
    "Advertisement",
    "Referral",
    "Website",
    "Other",
  ];
  const e = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
  const money = (value) =>
    new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: "INR",
      maximumFractionDigits: 0,
    }).format(value || 0);
  const day = (date) =>
    new Date(date).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const today = () => day(new Date());
  const when = (value) =>
    value
      ? new Date(value).toLocaleString("en-IN", {
          timeZone: "Asia/Kolkata",
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "—";
  const local = (value) =>
    value
      ? new Date(
          new Date(value).getTime() -
            new Date(value).getTimezoneOffset() * 60000,
        )
          .toISOString()
          .slice(0, 16)
      : "";
  const options = (items, selected) =>
    items
      .map((x) => {
        const v = typeof x === "string" ? x : x.id;
        const label = typeof x === "string" ? x : x.name;
        return `<option value="${e(v)}" ${v === selected ? "selected" : ""}>${e(label)}</option>`;
      })
      .join("");
  const salespeople = () =>
    state.users.filter((u) => u.role === "salesperson" && u.active);
  const owner = (id) =>
    state.users.find((u) => u.id === id)?.name || "Unassigned";
  const closed = (l) =>
    ["Purchased", "Not Interested", "Invalid Number"].includes(l.stage);
  const due = (l) =>
    l.followUpAt && !closed(l) && new Date(l.followUpAt) <= new Date();
  const button = (action, label, id = "", cls = "ghost-button") =>
    `<button type="button" class="${cls}" data-crm="${action}" data-id="${e(id)}">${e(label)}</button>`;
  function toast(error) {
    showToast(error.message || error);
  }
  function fields(label, control) {
    return `<label>${label}${control}</label>`;
  }
  function input(name, value = "", type = "text", extra = "") {
    return `<input name="${name}" type="${type}" value="${e(value)}" ${extra}>`;
  }
  function select(name, items, value, extra = "") {
    return `<select name="${name}" ${extra}>${options(items, value)}</select>`;
  }
  function modal(title, content, submit, handler) {
    const d = document.querySelector("#crmDialog");
    d.innerHTML = `<div class="crm-dialog-heading"><h3 id="crmDialogTitle">${e(title)}</h3></div><form id="crmModalForm">${content}<p id="crmFormError" role="alert"></p><div class="crm-dialog-footer">${button("close", "Cancel")}<button class="primary-button" type="submit">${e(submit)}</button></div></form>`;
    d.showModal();
    d.querySelector("form").onsubmit = async (event) => {
      event.preventDefault();
      const submitButton = d.querySelector("[type=submit]");
      submitButton.disabled = true;
      try {
        await handler(Object.fromEntries(new FormData(event.target)));
        d.close();
        if (currentUser) await refresh();
      } catch (error) {
        d.querySelector("#crmFormError").textContent = error.message;
      } finally {
        submitButton.disabled = false;
      }
    };
  }
  function permissions() {
    const role = currentUser.role;
    document.body.dataset.role = role;
    document.querySelector("#signedInUser").textContent = currentUser.name;
    document
      .querySelectorAll(".sync-panel,.form-panel")
      .forEach((el) => (el.hidden = role !== "admin"));
    document.querySelector("#crmStatus").innerHTML =
      role === "admin" &&
      state.clients.length === 0 &&
      legacyClientBackup().length
        ? `<div class="crm-notice">Your previous browser has ${legacyClientBackup().length} client records. Export a backup, then import them into the shared database. ${button("migrate", "Back up & import existing clients")}</div>`
        : "";
  }
  window.resetCRMAccess = () => {
    state = null;
    reports = [];
    reportTab = "salespeople";
    analytics = null;
    salesView.user = "";
    selectSalesGroup = selectedLeadIds = monthLeadIds = leadIndex = selectedReportCell = null;
    reportRevision++;
    for (const id of ["view-team","view-services","view-crm","view-sales-reports","view-purchases",
      "view-commission","crmDialog","clientServiceSuggestions","crmStatus","nutritionist","overviewNutritionist"])
      document.getElementById(id)?.replaceChildren();
  };
  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const next = await api("/api/state");
      if (currentUser && currentUser.id !== next.user.id) {
        currentUser = null;
        applyAuthState();
      }
      state = next;
      currentUser = state.user;
      clients = state.clients.map(normalizeClient);
      document.querySelector("#clientServiceSuggestions").innerHTML = state.services
        .filter((s) => s.active)
        .map((s) => `<option value="${e(s.name)}"></option>`)
        .join("");
      clientServerSnapshot = structuredClone(clients);
      for (const id of ["nutritionist", "overviewNutritionist"]) {
        const control = document.getElementById(id);
        if (!control) continue;
        const selected = control.value;
        const names = [
          ...new Set([
            ...(state.nutritionists || []),
            ...state.clients.map((c) => c.nutritionist).filter(Boolean),
          ]),
        ];
        control.innerHTML = options(names, selected);
      }
      const canSeeCRM = canView("crm"), canSeeReports = canView("sales-reports");
      if (canSeeCRM || canSeeReports) salesOverview ||= await import("./sales-overview.js");
      if (currentUser.role === "admin" && !demoData) {
        const [fixture, domain] = await Promise.all([import("./sales-demo.js"),import("./crm-domain.js")]);
        demoData = fixture.createSalesDemo();
        demoReports = domain;
      }
      permissions();
      render();
      if (canSeeCRM || canSeeReports) renderCRM();
      else {
        selectSalesGroup = selectedLeadIds = monthLeadIds = leadIndex = selectedReportCell = null;
        reportRevision++;
        document.querySelector("#view-sales-reports").replaceChildren();
        document.querySelector("#view-crm").replaceChildren();
      }
      if (currentUser.role === "finance") {
        document.querySelector("#view-purchases").innerHTML =
          '<section class="panel crm-panel"><h3>Purchases</h3>' +
          table(["Customer","Status","Value","Received","Balance"], state.purchases.map(s =>
            [e(s.name), s.confirmedAt ? when(s.confirmedAt) : "Pending approval", money(s.amount), money(s.received), money(s.amount-s.received)])) + "</section>";
        document.querySelector("#view-commission").innerHTML =
          '<section class="panel crm-panel"><h3>Commission</h3>' +
          table(["Customer","Salesperson","Received","Earned","Paid","Balance"], state.commissions.map(s =>
            [e(s.name), e(s.salesperson), money(s.received), money(s.earned), money(s.paid), money(s.balance)])) + "</section>";
      }
      renderTeam();
      renderServices();
      const wasMonitoring = document.querySelector("#view-monitor").classList.contains("active");
      switchView(location.hash.slice(1), { replace: true });
      applyAuthState();
      if (wasMonitoring && location.hash === "#view-monitor")
        window.monitorRefresh?.().catch(toast);
      if (currentUser.role !== "finance") await window.operationsRefresh?.(state);
      if (canView("sales-reports")) await loadReports();
    } finally {
      refreshing = false;
    }
  }
  window.crmRefresh = refresh;
  function setSalesSource(source) {
    salesView.source = source;
    salesOverview.setPeriod(salesView,source === "demo" ? "all" : "month");
  }
  function switchSalesSource(source, controlId) {
    if (currentUser.role !== "admin" || !["demo", "pdc"].includes(source)) return;
    setSalesSource(source);
    renderCRM();
    loadReports().then(() => document.getElementById(controlId)?.focus({preventScroll:true})).catch(toast);
  }
  // The live state remains the only input to writes, finance, team and operations.
  function salesDataset() {
    return currentUser.role === "admin" && salesView.source === "demo" ? demoData : state;
  }
  function openDetailButton(id, demo) {
    return demo
      ? `<button class="ghost-button" type="button" data-demo-detail="${e(id)}">Open</button>`
      : button("detail", "Open", id);
  }
  function leadRow(l) {
    const demo = salesView.source === "demo";
    const {sale, calls, lastCall, salesperson} = leadIndex.get(l.id);
    const phone = demo ? e(l.phone) : `<a href="tel:${e(l.phone)}">${e(l.phone)}</a>`;
    const follow = l.followUpAt && !closed(l);
    const balance = sale ? sale.amount - sale.received : 0;
    const payment = sale ? `<small>${money(sale.received)} received</small><small class="${balance > 0 ? "crm-overdue" : "crm-paid"}">${!sale.confirmedAt ? "Awaiting approval" : balance > 0 ? money(balance) + " pending" : "Fully paid"}</small>` : "";
    const note = l.reason || lastCall?.notes || l.notes;
    const contribution = selectedReportCell?.contributions?.get(l.id);
    let activity = "";
    if (contribution != null) {
      const unit = selectedReportCell.key === "totalCalls" ? "call" : "follow-up";
      activity = selectedReportCell.key === "talkSeconds" ? duration(contribution) + " talk time"
        : contribution + " " + unit + (contribution === 1 ? "" : "s");
    }
    return `<tr>
      <td><strong>${e(l.name)}</strong><small>${phone}${l.city ? " · " + e(l.city) : ""}</small>
        <small>${e(l.service)} · ${e(l.source)}</small>
        ${activity ? `<small class="sales-contribution">${activity} in this report</small>` : ""}
        ${selectedLeadIds && note ? `<small class="crm-lead-note">${e(note)}</small>` : ""}</td>
      <td>${e(salesperson)}<small>${e(l.priority || "Warm")} priority</small></td>
      <td><span class="crm-stage">${e(l.stage)}</span>
        ${payment || `<small>${calls ? (activity ? "" : calls + (calls === 1 ? " call" : " calls") + " · ") + e(lastCall.outcome) : "No calls yet"}</small>`}</td>
      <td class="${due(l) ? "crm-overdue" : ""}">${follow ? when(l.followUpAt) : "—"}
        ${due(l) ? "<small>Overdue</small>" : ""}${!follow && sale?.confirmedAt ? `<small>Confirmed ${when(sale.confirmedAt)}</small>` : ""}</td>
      <td><div class="crm-row-actions">${openDetailButton(l.id,demo)}${!demo && !closed(l) ? button("call","Log call",l.id) : ""}</div></td></tr>`;
  }
  function indexSalesLeads(data) {
    const names = new Map(data.users.map(u => [u.id, u.name]));
    leadIndex = new Map(data.leads.map(l=>[l.id, {
      salesperson:names.get(l.assignedTo) || "Unassigned", calls:0,
    }]));
    for (const sale of data.sales) {
      const entry=leadIndex.get(sale.leadId);
      if (entry) entry.sale=sale;
    }
    for (const call of data.calls) {
      const entry=leadIndex.get(call.leadId);
      if (!entry) continue;
      entry.calls++;
      if (!entry.lastCall || call.createdAt > entry.lastCall.createdAt) entry.lastCall=call;
    }
  }
  function mountLP(view) {
    if (currentUser.role !== "admin" || !canView("crm")) { view.classList.remove("lp-active"); return; }
    const bar = document.createElement("div");
    bar.className = "crm-row-actions crm-periods lp-switch";
    bar.innerHTML = '<button type="button">PDC</button><button type="button">CFL · LP only</button>';
    const [local,remote] = bar.children;
    const panel = document.createElement("section");
    panel.className = "panel crm-panel lp-panel";
    view.prepend(bar,panel);
    function select(lp) {
      view.classList.toggle("lp-active",lp);
      panel.hidden = !lp;
      local.setAttribute("aria-pressed",String(!lp));
      remote.setAttribute("aria-pressed",String(lp));
    }
    local.onclick = () => select(false);
    remote.onclick = async () => {
      select(true);
      remote.disabled = true;
      panel.textContent = "Loading LP leads and calls…";
      try {
        const {leads,calls} = await api("/api/cfl-lp");
        if (!panel.isConnected) return;
        panel.innerHTML = `<div class="crm-page-heading"><h2>CFL · LP only</h2><button type="button" class="ghost-button">Refresh</button></div>
          <p>Read only · Only LP workshops · IST dates · CFL CallFlow and imported calls.</p>
          <div class="crm-filters"><label>Search leads<input type="search" placeholder="Name or mobile"></label>
          <label>From<input type="date"></label><label>To<input type="date"></label>
          <label>Show<select><option>Leads</option><option>Calls</option></select></label></div>
          <div class="lp-results" aria-live="polite"></div>`;
        panel.querySelector("button").onclick = () => remote.click();
        const [search,from,to] = panel.querySelectorAll("input");
        const list = panel.querySelector("select");
        const results = panel.querySelector(".lp-results");
        const day = value => {
          const ms = Date.parse(value);
          return Number.isFinite(ms) ? new Date(ms+19800000).toISOString().slice(0,10) : "";
        };
        const within = value => (!from.value || day(value)>=from.value) && (!to.value || (day(value) && day(value)<=to.value));
        let limit;
        function draw(reset=true) {
          if (reset) limit=50;
          if (from.value && to.value && from.value>to.value) {
            results.textContent="Choose an end date on or after the start date.";
            return;
          }
          const q=search.value.trim().toLowerCase();
          const matched = new Map(leads.filter(l => [l.name,l.phone].join(" ").toLowerCase().includes(q)).map(l=>[l.id,l]));
          const created = [...matched.values()].filter(l=>within(l.createdAt));
          const attempts = (calls || []).filter(c=>matched.has(c.leadId) && within(c.startedAt))
            .sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt));
          const counts = new Map();
          for (const c of attempts) counts.set(c.leadId,(counts.get(c.leadId)||0)+1);
          const showCalls = list.value==="Calls";
          const rows=showCalls ? attempts : created;
          const headers=showCalls ? ["Lead","Salesperson","Started (IST)","Outcome","Talk time"] : ["Lead","Mobile","Owner","Stage","Created (IST)","Calls in period"];
          results.innerHTML = metrics([["Leads created",created.length],["Calls",calls ? attempts.length : "—"],
            ["Connected",calls ? attempts.filter(c=>c.connected).length : "—"],
            ["Talk time",calls ? duration(attempts.reduce((n,c)=>n+c.duration,0)) : "—"]]) +
            (calls ? "" : "<p>Call data unavailable in CFL.</p>") +
            "<p>Lead dates use creation time. Calls include older LP leads called during the period.</p>" +
            table(headers,rows.slice(0,limit).map(r=>showCalls ?
              [e(matched.get(r.leadId).name),e(r.actor),when(r.startedAt),e(r.outcome),duration(r.duration)] :
              [e(r.name),e(r.phone),e(r.owner || "Unassigned"),e(r.stage),day(r.createdAt) || "—",calls ? counts.get(r.id)||0 : "—"])) +
            (rows.length>limit ? '<button type="button" class="ghost-button">Show more</button>' : "");
          const more=results.querySelector("button");
          if (more) more.onclick=()=>{limit+=50;draw(false);};
        }
        for (const field of [search,from,to,list]) field.oninput=()=>draw();
        draw();
      } catch (err) {
        panel.textContent = err.message || "CFL data unavailable.";
      } finally {
        remote.disabled = false;
      }
    };
    const active=view.classList.contains("lp-active");
    select(active);
    if (active) remote.click();
  }
  function renderCRM() {
    const el = document.querySelector("#view-crm");
    const hasRecords = !!(state.leads.length || state.calls.length || state.sales.length);
    if (salesView.user !== state.user.id) {
      setSalesSource(currentUser.role === "admin" && !hasRecords ? "demo" : "pdc");
      salesView.user = state.user.id;
      el.replaceChildren();
      document.querySelector("#view-sales-reports").replaceChildren();
    } else if (currentUser.role !== "admin" || (hasRecords && !salesView.hadRecords)) {
      if (salesView.source !== "pdc") setSalesSource("pdc");
    }
    salesView.hadRecords = hasRecords;
    if (!canView("crm")) {
      el.replaceChildren();
      monthLeadIds = leadIndex = null;
      return;
    }
    if (el.dataset.source !== salesView.source) el.replaceChildren();
    el.dataset.source = salesView.source;
    const data = salesDataset();
    const demo = data === demoData;
    indexSalesLeads(data);
    const old = {
      search: document.querySelector("#crmSearch")?.value || "",
      owner: document.querySelector("#crmOwner")?.value || "",
      stage: document.querySelector("#crmStage")?.value || "",
      follow: document.querySelector("#crmFollow")?.value || "",
      service: document.querySelector("#crmService")?.value || "",
    };
    const isAdmin = currentUser.role === "admin";
    const openLeads = data.leads.filter((l) => !closed(l));
    const unassigned = openLeads.filter((l) => !l.assignedTo).length;
    const summary = data.leads.length ? `<small>${data.leads.length} total · ${openLeads.length} open · ${data.leads.filter(due).length} overdue${isAdmin ? ` · ${unassigned} unassigned · ${data.sales.filter(s => !s.confirmedAt).length} awaiting approval` : ""}</small>` : "";
    const {pending,confirmed} = purchaseQueue();
    document.querySelector("#view-purchases").innerHTML = isAdmin ? pending + confirmed : "";
    el.innerHTML = `<div class="crm-page-heading"><div><h2>1. Sales Overview</h2></div><div class="crm-row-actions">${isAdmin ? button("new-salesperson", "+ Add salesperson") + button("import-leads", "Import leads") : ""}${button("refresh", "Refresh")}${button("new-lead", "+ New Lead", "", "primary-button")}</div></div>
    <section class="panel crm-panel" id="salesOverview" aria-label="Sales overview"></section>
    <section class="panel crm-panel" aria-label="Leads" id="salesLeadList">
    <div class="crm-page-heading"><h3 id="salesLeadsTitle" tabindex="-1">${demo ? "Demo leads" : "PDC leads"}</h3>${summary}<button type="button" class="ghost-button" id="salesReturn">Back to report</button></div>
    <div id="salesSelection" hidden></div>
    <div class="crm-filters"><label>Search leads<input id="crmSearch" type="search" placeholder="Name or mobile number" value="${e(old.search)}"></label>${
      currentUser.role === "admin"
        ? `<label>Salesperson<select id="crmOwner"><option value="">All</option>${options(
            data.users.filter((u) => u.role === "salesperson"),
            old.owner,
          )}<option value="unassigned" ${old.owner === "unassigned" ? "selected" : ""}>Unassigned</option></select></label>`
        : ""
    }<label>Service<select id="crmService"><option value="">All services</option>${options(data.services, old.service)}</select></label><label>Stage<select id="crmStage"><option value="">All</option>${options(stages, old.stage)}</select></label><label>Follow-up<select id="crmFollow">${options(
      [
        { id: "", name: "All" },
        { id: "due", name: "Today & overdue" },
        { id: "today", name: "Today" },
        { id: "overdue", name: "Overdue" },
        { id: "upcoming", name: "Upcoming" },
      ],
      old.follow,
    )}</select></label></div><div class="crm-table-wrap"><table class="crm-table"><thead><tr><th>Lead</th><th>Salesperson</th><th>Stage</th><th>Next follow-up (IST)</th><th>Actions</th></tr></thead><tbody id="crmLeadRows"></tbody></table></div></section>
    ${demo ? "" : pending}${!isAdmin && data.sales.some(s => s.confirmedAt) ? confirmed : ""}`;
    ["crmSearch", "crmOwner", "crmStage", "crmFollow", "crmService"].forEach(
      (id) =>
        document
          .getElementById(id)
          ?.addEventListener(
            id === "crmSearch" ? "input" : "change",
            filterLeads,
          ),
    );
    el.querySelector("#salesReturn").onclick = () => {
      const target = el.querySelector("#salesOverview [aria-pressed=true]") || el.querySelector("#leadStatusTitle");
      target.focus({preventScroll:true});
      target.scrollIntoView({block:"center",behavior:"instant"});
    };
    mountLP(el);
    selectSalesGroup = salesOverview.mountSalesOverview(el.querySelector("#salesOverview"), data, salesView, showSalesGroup, switchSalesSource);
  }
  function showSalesGroup(label, ids, move, statuses, drill, monthIds) {
    const selected = document.querySelector("#salesSelection");
    const panel = document.querySelector("#salesLeadList");
    selectedLeadIds = ids ? new Set(ids) : null;
    monthLeadIds = monthIds ? new Set(monthIds) : null;
    selectedReportCell = drill;
    const title = panel.querySelector("#salesLeadsTitle");
    const heading = salesView.source === "demo" ? "Demo leads" : "PDC leads";
    title.textContent = monthLeadIds ? heading + " · " + salesOverview.monthLabel(salesView.month) : heading;
    selected.hidden = !selectedLeadIds;
    panel.querySelector(".crm-page-heading small")?.toggleAttribute("hidden",!!selectedLeadIds || !!monthLeadIds);
    selected.replaceChildren();
    if (selectedLeadIds) {
      const statusPicker = salesView.status
        ? `<select aria-label="Lead status" id="salesGroupStatus">${options(statuses.map(s=>({id:s.id,name:s.name+" ("+s.ids.length+")"})),salesView.status)}</select>`
        : `<strong>${e(label)}</strong>`;
      selected.innerHTML = `${statusPicker}
        <span id="salesResultCount" role="status"></span>
        <button type="button" class="ghost-button" data-sales-clear>Clear</button>`;
      const picker = selected.querySelector("select");
      if (picker) picker.onchange = () => selectSalesGroup(picker.value);
      selected.querySelector("[data-sales-clear]").onclick = () => {
        selectSalesGroup();
        document.querySelector("#crmSearch").focus({preventScroll:true});
      };
      if (move) {
        for (const control of panel.querySelectorAll(".crm-filters :is(input,select)")) control.value = "";
      }
    }
    filterLeads();
    if (move && selectedLeadIds) {
      panel.querySelector("h3").focus({preventScroll:true});
      panel.scrollIntoView({block:"start",behavior:"instant"});
    }
  }
  function filterLeads() {
    const q = (document.querySelector("#crmSearch")?.value || "").toLowerCase(),
      person = document.querySelector("#crmOwner")?.value || "",
      service = document.querySelector("#crmService").value,
      stage = document.querySelector("#crmStage").value,
      follow = document.querySelector("#crmFollow").value;
    const data = salesDataset();
    // Activity can include older leads. Clear returns to just this month's new leads.
    const visibleIds = selectedLeadIds || monthLeadIds;
    const filtered = data.leads.filter(
      (l) =>
        (!visibleIds || visibleIds.has(l.id)) &&
        `${l.name} ${l.phone} ${l.service} ${l.source}`
          .toLowerCase()
          .includes(q) &&
        (!person ||
          (person === "unassigned"
            ? !l.assignedTo
            : l.assignedTo === person)) &&
        (!service || l.serviceId === service) &&
        (!stage || l.stage === stage) &&
        (!follow ||
          (l.followUpAt &&
            !closed(l) &&
            (follow === "due"
              ? day(l.followUpAt) === today() || due(l)
              : follow === "today"
              ? day(l.followUpAt) === today()
              : follow === "overdue"
                ? due(l)
                : new Date(l.followUpAt) > new Date()))),
    );
    if (follow) filtered.sort((a, b) => a.followUpAt.localeCompare(b.followUpAt));
    const count = document.querySelector("#salesResultCount");
    if (count) count.textContent = filtered.length + (filtered.length === 1 ? " lead" : " leads");
    const empty = selectedLeadIds?.size === 0 ? "No leads contributed to this figure."
      : !selectedLeadIds && monthLeadIds?.size === 0 ? "No leads were created this month. Choose another month."
      : data.leads.length ? "Adjust your filters to see more leads." : "Add your first lead to start tracking calls.";
    document.querySelector("#crmLeadRows").innerHTML =
      filtered.map(leadRow).join("") ||
      `<tr><td colspan="5" class="crm-empty"><strong>${data.leads.length ? "No matching leads." : "No leads yet."}</strong><p>${empty}</p></td></tr>`;
  }
  function leadForm(id) {
    const l = state.leads.find((l) => l.id === id) || {
      stage: "New",
      source: "Instagram",
      assignedTo: currentUser.role === "salesperson" ? currentUser.id : "",
    };
    modal(
      id ? "Edit lead" : salesView.source === "demo" ? "New lead in PDC CRM" : "New lead",
      `<div class="crm-form-grid">${fields("Name", input("name", l.name, "text", 'required maxlength="120"'))}${fields("Mobile number", input("phone", l.phone, "tel", "required"))}${fields("City", input("city", l.city))}${fields(
        "Service of interest",
        select(
          "serviceId",
          state.services.filter((s) => s.active || s.id === l.serviceId),
          l.serviceId || "pdc",
          "required",
        ),
      )}${fields("Lead source", input("source", l.source || "Other", "text", 'required maxlength="120" list="crmSourceSuggestions"'))}<datalist id="crmSourceSuggestions">${sources.map((v) => `<option value="${e(v)}">`).join("")}</datalist>${fields("Source details / campaign", input("sourceDetails", l.sourceDetails, "text", 'maxlength="500"'))}${["admin", "teamleader"].includes(currentUser.role) ? fields("Salesperson", `<select name="assignedTo"><option value="">Unassigned</option>${options(salespeople(), l.assignedTo)}</select>`) : ""}${fields(
        "Stage",
        select(
          "stage",
          stages.filter((s) => s !== "Purchased"),
          l.stage,
        ),
      )}${fields("Priority", select("priority", ["Hot", "Warm", "Cold"], l.priority || "Warm"))}${fields("Next follow-up (your local time)", input("followUpAt", local(l.followUpAt), "datetime-local"))}${fields("Reason for lost / deferred / invalid lead", input("reason", l.reason))}${fields("Notes", `<textarea name="notes" rows="3" maxlength="5000">${e(l.notes)}</textarea>`)}</div>`,
      id ? "Save changes" : "Create lead",
      async (b) => {
        if (b.followUpAt) b.followUpAt = new Date(b.followUpAt).toISOString();
        if (id) b.expectedUpdatedAt = l.updatedAt;
        await api(id ? `/api/leads/${id}` : "/api/leads", {
          method: id ? "PATCH" : "POST",
          body: JSON.stringify(b),
        });
        showToast("Lead saved.");
      },
    );
  }
  function callForm(id) {
    const l = state.leads.find((l) => l.id === id);
    modal(
      `Log call · ${l.name}`,
      `<p>Call time and salesperson are recorded automatically.</p><div class="crm-form-grid">${fields("Call outcome", select("outcome", ["Connected", "No Answer", "Switched Off", "Invalid Number"], "Connected"))}${fields(
        "Lead stage after call",
        select(
          "stage",
          stages.filter((s) => s !== "Purchased"),
          l.stage === "New" ? "Connected" : l.stage,
        ),
      )}${fields("Next follow-up (your local time)", input("followUpAt", local(l.followUpAt), "datetime-local"))}${fields("Reason for lost / deferred / invalid lead", input("reason", l.reason))}${fields("Call duration (seconds, optional)", input("durationSeconds", "", "number", 'min="0" max="86400" step="1"'))}${fields("What did you discuss?", `<textarea name="notes" required rows="4" maxlength="5000"></textarea>`)}</div>`,
      "Save call",
      async (b) => {
        if (b.followUpAt) b.followUpAt = new Date(b.followUpAt).toISOString();
        b.expectedUpdatedAt = l.updatedAt;
        await api(`/api/leads/${id}/calls`, {
          method: "POST",
          body: JSON.stringify(b),
        });
        showToast("Call logged.");
      },
    );
    document.querySelector("[name=outcome]").onchange = (event) => {
      document.querySelector("[name=stage]").value =
        event.target.value === "Connected"
          ? "Connected"
          : event.target.value === "Invalid Number"
            ? "Invalid Number"
            : "Contact Attempted";
    };
  }
  function saleForm(id) {
    const l = state.leads.find((l) => l.id === id);
    const service = state.services.find((s) => s.id === l.serviceId) || {
      kind: "pdc",
      months: 3,
    };
    modal(
      `Record purchase · ${l.name}`,
      `<div class="crm-form-grid">${fields("Purchased plan", input("plan", l.service, "text", "required"))}${fields("Plan duration (months)", input("months", service.months, "number", 'required min="1" max="60"'))}${fields("Total service amount (₹)", input("amount", service.price || "", "number", 'required min="1" step="0.01"'))}${fields("Received amount (₹)", input("received", 0, "number", 'required min="0" step="0.01"'))}${fields("Payment mode", select("paymentMode", ["UPI", "Online", "Cash", "Bank Transfer", "Card"], "UPI"))}${fields("Service start date", input("startDate", today(), "date", "required"))}${service.kind === "pdc" ? fields("Nutritionist", select("nutritionist", state.nutritionists || ["Dr Luv Patel", "Dt Nilesh Lakhani"], "Dr Luv Patel")) : fields("Service delivery leader", input("deliveryOwner", service.deliveryOwner))}</div>${currentUser.role === "admin" ? '<label class="crm-checkbox"><input type="checkbox" name="confirmed"> I have verified this purchase and payment.</label>' : "<p>The admin will verify payment before this becomes a confirmed sale.</p>"}`,
      "Record purchase",
      async (b) => {
        b.confirmed = b.confirmed === "on";
        b.expectedUpdatedAt = l.updatedAt;
        await api(`/api/leads/${id}/sale`, {
          method: "POST",
          body: JSON.stringify(b),
        });
        showToast(
          b.confirmed
            ? "Purchase confirmed."
            : "Purchase sent for admin confirmation.",
        );
      },
    );
  }
  function detail(id) {
    const l = state.leads.find((l) => l.id === id),
      sale = state.sales.find((s) => s.leadId === id),
      calls = state.calls
        .filter((c) => c.leadId === id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const d = document.querySelector("#crmDialog");
    d.innerHTML = `<div class="crm-dialog-heading"><div><h3 id="crmDialogTitle">${e(l.name)}</h3><a href="tel:${e(l.phone)}">${e(l.phone)}</a></div>${button("close", "Close")}</div><dl class="crm-detail-grid"><div><dt>Salesperson</dt><dd>${e(owner(l.assignedTo))}</dd></div><div><dt>Stage</dt><dd>${e(l.stage)}</dd></div><div><dt>Source</dt><dd>${e(l.source)}</dd></div><div><dt>Service</dt><dd>${e(l.service)}</dd></div><div><dt>City</dt><dd>${e(l.city) || "—"}</dd></div><div><dt>Next follow-up (IST)</dt><dd>${when(l.followUpAt)}</dd></div></dl>${l.notes ? `<p>${e(l.notes)}</p>` : ""}${l.sourceDetails ? `<p><strong>Campaign / source details:</strong> ${e(l.sourceDetails)}</p>` : ""}${l.reason ? `<p><strong>Reason:</strong> ${e(l.reason)}</p>` : ""}<div class="crm-row-actions">${button("add-note", "Add activity note", id)}${canView("operations") ? `<button type="button" class="ghost-button" data-ops="message" data-id="${e(id)}">WhatsApp follow-up</button>` : ""}${l.stage !== "Purchased" ? button("edit-lead", "Edit lead", id) : ""}${!closed(l) ? button("call", "Log call", id) : ""}${!sale && !closed(l) ? button("sale", "Record purchase", id, "primary-button") : ""}</div>${sale ? `<section class="crm-purchase"><h4>${sale.confirmedAt ? "Confirmed purchase" : "Payment confirmation pending"}</h4><p>${e(sale.plan)} · ${sale.months} months · ${e(sale.nutritionist || sale.deliveryOwner || "No delivery leader assigned")}</p><p>Service: ${money(sale.amount)} · Received: ${money(sale.received)} · Pending: ${money(sale.amount - sale.received)}</p>${!sale.confirmedAt && currentUser.role === "admin" ? button("confirm-sale", "Confirm purchase", id, "primary-button") + button("cancel-sale", "Cancel pending purchase", id) : ""}${sale.confirmedAt && !sale.clientId && currentUser.role === "admin" && sale.received < sale.amount ? button("add-payment", "Record payment", id) : ""}</section>` : ""}${activityTimeline(id)}<h4>Call history (${calls.length}) · ${duration(calls.reduce((n, c) => n + (c.durationSeconds || 0), 0))} total</h4><div class="crm-timeline">${calls.map((c) => `<article><strong>${e(c.outcome)}</strong><small>Stage: ${e(c.stage || "—")} · Duration: ${c.durationSeconds == null ? "Not recorded" : duration(c.durationSeconds)}</small><small>${when(c.createdAt)} · ${e(c.actorName)}</small><p>${e(c.notes)}</p>${canView("operations") ? `<button type="button" class="ghost-button" data-ops="insight" data-id="${e(c.id)}">Recording & summary</button>` : ""}${c.summary ? `<p><strong>AI summary — review for accuracy:</strong> ${e(c.summary)}</p>` : ""}${c.reason ? `<p><strong>Reason:</strong> ${e(c.reason)}</p>` : ""}${c.followUpAt ? `<small>Next follow-up: ${when(c.followUpAt)}</small>` : ""}</article>`).join("") || "<p>No calls logged yet.</p>"}</div>`;
    d.showModal();
  }
  function demoLeadDetail(id) {
    if (!demoData || salesDataset() !== demoData) return;
    const lead = demoData.leads.find(l => l.id === id);
    if (!lead) return;
    const {salesperson, sale} = leadIndex.get(id);
    const calls = demoData.calls.filter(c => c.leadId === id);
    const events = [
      ...demoData.activities.filter(a => a.leadId === id),
      ...calls.map(c=>({
        ...c, type:c.outcome + (c.durationSeconds ? " · " + duration(c.durationSeconds) : ""), text:c.notes,
      })),
    ].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    const summary = [
      ["Lead status",salesOverview.leadStatusName(lead,sale,calls)],["Salesperson",salesperson],
      ["Product",lead.service],["Source",lead.source],
      ["Created (IST)",when(lead.createdAt)],["Next follow-up (IST)",when(lead.followUpAt)],
    ];
    const dialog = document.querySelector("#crmDialog");
    dialog.innerHTML = `<div class="crm-dialog-heading">
      <div><small class="demo-caption">Demo lead · Read only</small>
        <h3 id="crmDialogTitle">${e(lead.name)}</h3>
        <small>${e(lead.phone)} · ${e(lead.city)}</small></div>${button("close","Close")}</div>
      <dl class="crm-detail-grid">${summary.map(([label,value])=>`<div><dt>${label}</dt><dd>${e(value)}</dd></div>`).join("")}</dl>
      ${sale ? `<section class="demo-balances">${[["Booked",sale.amount],["Received",sale.received],["Pending",sale.amount-sale.received]]
        .map(([name,amount])=>`<div><small>${name}</small><strong>${money(amount)}</strong></div>`).join("")}</section>` : ""}
      <h4>Notes</h4><p>${e(lead.notes)} ${e(lead.reason)}</p>
      <h4>Calls & activity</h4><div class="crm-timeline">${events.map(event=>
        `<article><strong>${e(event.type.replace("followup_", "Follow-up ").replaceAll("_"," "))}</strong>
          <small>${when(event.createdAt)} · ${e(event.actorName)}</small><p>${e(event.text)}</p></article>`
      ).join("")}</div>`;
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  async function loadReports(range) {
    if (!canView("sales-reports")) return;
    const revision = ++reportRevision;
    const view = document.querySelector("#view-sales-reports");
    const data = salesDataset();
    const demo = data === demoData;
    if (view.dataset.source !== salesView.source) {
      view.replaceChildren();
      view.dataset.source = salesView.source;
    }
    // Carry a monthly selection across both views. Other custom dates stay local to Reports.
    const month = salesView.month;
    if (!range && (month || view.querySelector("#reportMonth")?.value)) {
      range = salesOverview.dateRange(salesView.period,month);
    }
    const from = range ? range.from || "" : document.querySelector("#reportFrom")?.value || "",
      to = range ? range.to || "" : document.querySelector("#reportTo")?.value || "",
      person = document.querySelector("#reportOwner")?.value || "",
      serviceId = document.querySelector("#reportService")?.value || "",
      source = document.querySelector("#reportSource")?.value || "";
    const filters = {from,to,salesperson:person,serviceId,source};
    if (demo) {
      const {users,leads,calls,sales,services,activities} = data;
      reports = demoReports.salesReport(users,leads,calls,sales,filters);
      analytics = demoReports.analyticsReport(users,leads,calls,sales,services,filters,activities);
    } else {
      const query = new URLSearchParams(filters);
      const result = await Promise.all([
        api(`/api/reports?${query}`),
        api(`/api/analytics?${query}`),
      ]);
      if (revision !== reportRevision || !currentUser || currentUser.id !== data.user.id) return;
      [reports,analytics] = result;
    }
    const datasetSelect = currentUser.role === "admin" ?
      `<select id="reportMode" aria-label="Sales report data">${options([
        {id:"pdc",name:"PDC CRM"},{id:"demo",name:"Demo leads"},
      ],salesView.source)}</select>` : "";
    const t = analytics.totals;
    // The reports API returns all-date workload. Monthly uses the same lead IDs as
    // Complete Lead Status, narrowed further by the detailed report filters.
    if (month && canView("crm")) {
      const dueByOwner = new Map();
      t.unworked = t.overdue = 0;
      for (const lead of data.leads) {
        if (!monthLeadIds.has(lead.id) || closed(lead) ||
            (person && lead.assignedTo !== person) ||
            (serviceId && lead.serviceId !== serviceId) ||
            (source && lead.source !== source)) continue;
        if (!leadIndex.get(lead.id).calls) t.unworked++;
        if (due(lead)) {
          t.overdue++;
          dueByOwner.set(lead.assignedTo,(dueByOwner.get(lead.assignedTo) || 0) + 1);
        }
      }
      for (const row of reports) row.due = dueByOwner.get(row.id) || 0;
    }
    const summary = metrics([
      ["Call attempts", t.attempts],
      ["Confirmed purchases", t.confirmed],
      ["Unique confirmed people", t.people],
      ["Awaiting approval", t.awaitingApproval],
      ["Service value", money(t.revenue)],
      ["Received", money(t.received)],
      ["Pending collection", money(t.pending)],
      ["Talk time recorded", duration(t.talkTimeSeconds)],
    ]);
    view.innerHTML =
      `<div class="crm-page-heading"><div><h2>Sales reports${month ? " · " + salesOverview.monthLabel(month) : ""}</h2><p>${month ? t.leads + " new leads" : "Current workload"} · ${t.unworked} open leads without calls · ${t.overdue} overdue follow-ups</p></div><div class="crm-row-actions">${datasetSelect}${button("analytics-export", "Export current table")}</div></div>${summary}
      <section class="panel crm-panel"><div class="crm-row-actions crm-periods">${button("period-today", "Today")}${button("period-week", "This week")}${button("period-month", "This month")}${button("period-all", "All time")}
        <label class="sales-month-field">Monthly ${salesOverview.monthInput("reportMonth",month)}</label></div>
      <div class="crm-filters"><label>From<input id="reportFrom" type="date" value="${e(from)}"></label><label>To<input id="reportTo" type="date" value="${e(to)}"></label>${
        currentUser.role === "admin"
          ? `<label>Salesperson<select id="reportOwner"><option value="">All salespeople and admin activity</option>${options(
              data.users.filter((u) => u.role === "salesperson"),
              person,
            )}</select></label>`
          : ""
      }<label>Service<select id="reportService"><option value="">All services</option>${options(data.services, serviceId)}</select></label><label>Source<select id="reportSource"><option value="">All sources</option>${options([...new Set(data.leads.map((l) => l.source))].sort(), source)}</select></label>${button("report-refresh", "Apply filters", "", "primary-button")}</div>
      <div class="crm-row-actions crm-periods" aria-label="Report tables">${[
        ["salespeople", "Salespeople"],
        ["services", "Services"],
        ["sources", "Lead sources"],
        ["effort", "Lead effort"],
        ["calls", "Call log"],
      ]
        .map(([key, label]) =>
          button(
            "report-tab",
            label,
            key,
            reportTab === key ? "primary-button" : "ghost-button",
          ),
        )
        .join("")}</div><div id="reportTable"></div>
      <details class="crm-help"><summary>How the report is calculated</summary>
      <p>Dates use IST. Leads use creation dates, calls use call dates and purchases use confirmation dates. ${month ? "Workload counts leads created in the selected month." : "Current workload includes all dates."} Two services bought by one person count as two purchases and one buyer. Collections show the current balance for purchases in the selected period.</p>
      <p>Talk time excludes calls without a recorded duration. Lead conversion uses leads created in the period. Call conversion uses distinct connected leads. Admin calls appear in service and source totals and the call log. The salesperson table covers salespeople only.</p></details></section>`;
    view.querySelector("#reportMode")?.addEventListener("change",event=>switchSalesSource(event.target.value,"reportMode"));
    mountLP(view);
    salesOverview.bindMonthInput(view.querySelector("#reportMonth"),salesView,() => {
      renderCRM();
      loadReports(salesOverview.dateRange(salesView.period,salesView.month))
        .then(() => view.querySelector("#reportMonth")?.focus({preventScroll:true})).catch(toast);
    });
    renderReportTable(data);
  }
  function reportData() {
    if (reportTab === "salespeople")
      return {
        headers: [
          "Salesperson",
          "Assigned leads",
          "Call attempts",
          "Connected calls",
          "No answer",
          "Switched off",
          "Invalid number",
          "Connection %",
          "Connected leads",
          "Talk time",
          "Confirmed purchases",
          "Service value",
          "Received",
          "Pending",
          "Follow-ups due",
          "Lead conversion %",
          "Call conversion %",
        ],
        rows: reports.map((r) => [
          r.name,
          r.assigned,
          r.attempts,
          r.connectedCalls,
          r.noAnswer,
          r.switchedOff,
          r.invalidNumber,
          r.connectionRate.toFixed(1),
          r.connected,
          duration(r.talkTimeSeconds),
          r.buyers,
          money(r.revenue),
          money(r.received),
          money(r.pending),
          r.due,
          r.leadConversion.toFixed(1),
          r.callConversion.toFixed(1),
        ]),
      };
    if (["services", "sources"].includes(reportTab))
      return {
        headers: [
          reportTab === "services" ? "Service" : "Source",
          "New leads",
          "Calls",
          "Connected calls",
          "Leads worked",
          "Confirmed purchases",
          "Unique people",
          "Talk time",
          "Service value",
          "Received",
          "Pending",
        ],
        rows: (reportTab === "services"
          ? analytics.byService
          : analytics.bySource
        ).map((r) => [
          r.name,
          r.leads,
          r.attempts,
          r.connected,
          r.workedLeads,
          r.confirmed,
          r.people,
          duration(r.talkTimeSeconds),
          money(r.revenue),
          money(r.received),
          money(r.pending),
        ]),
      };
    if (reportTab === "effort")
      return {
        headers: [
          "Lead",
          "Phone",
          "Service",
          "Salesperson",
          "Stage",
          "Calls",
          "Connected",
          "Activities",
          "Talk time",
          "Last call (IST)",
          "Latest discussion",
          "Next follow-up (IST)",
        ],
        rows: analytics.effort.map((r) => [
          r.name,
          r.phone,
          r.service,
          r.owner,
          r.stage,
          r.attempts,
          r.connected,
          r.activities,
          duration(r.talkTimeSeconds),
          when(r.lastCallAt),
          r.lastNote,
          when(r.followUpAt),
        ]),
        ids: analytics.effort.map((r) => r.id),
      };
    return {
      headers: [
        "Time (IST)",
        "Salesperson",
        "Lead",
        "Service",
        "Outcome",
        "Stage",
        "Duration",
        "Discussion",
        "Next follow-up (IST)",
      ],
      rows: analytics.calls.map((c) => [
        when(c.createdAt),
        c.actorName,
        c.leadName,
        c.serviceName,
        c.outcome,
        c.stage || "—",
        c.durationSeconds == null
          ? "Not recorded"
          : duration(c.durationSeconds),
        c.notes,
        when(c.followUpAt),
      ]),
      ids: analytics.calls.map((c) => c.leadId),
    };
  }
  function renderReportTable(data) {
    const leadIds = new Set(data.leads.map(l=>l.id));
    const { headers, rows, ids: detailIds } = reportData();
    const ids = canView("crm") && detailIds;
    document.querySelector("#reportTable").innerHTML = table(
      headers.concat(ids ? ["Details"] : []),
      rows.map((r, i) =>
        r
          .map(e)
          .concat(
            ids
              ? [
                  ids[i] && leadIds.has(ids[i])
                    ? openDetailButton(ids[i],data === demoData)
                    : "—",
                ]
              : [],
          ),
      ),
      false,
    );
  }
  const duration = (seconds) =>
    `${Math.floor((seconds || 0) / 60)}m ${Math.round((seconds || 0) % 60)}s`;
  const metrics = (entries) =>
    `<div class="crm-metrics">${entries.map(([label, value]) => `<article><p>${e(label)}</p><strong>${e(value)}</strong></article>`).join("")}</div>`;
  const table = (headers, rows, stackOnMobile = true) =>
    `<div class="crm-table-wrap"><table class="crm-table${stackOnMobile ? " crm-records" : ""}"><thead><tr>${headers.map((h) => `<th>${e(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td data-col="${e(headers[i])}">${c}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="${headers.length}" class="crm-empty">No records match this view.</td></tr>`}</tbody></table></div>`;
  function activityTimeline(id) {
    const entries = (state.activities || [])
      .filter((a) => a.leadId === id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return `<h4>Activity history</h4><div class="crm-timeline">${entries.map((a) => `<article><strong>${e(a.type.replaceAll("_", " "))}</strong><small>${when(a.createdAt)} · ${e(a.actorName)}</small><p>${e(a.text)}</p></article>`).join("") || "<p>No activity notes yet.</p>"}</div>`;
  }
  function purchaseQueue() {
    const sales = state.sales.filter((s) => !s.confirmedAt);
    const pending = sales.length ? `<section class="panel crm-panel"><h3>Purchases awaiting admin approval (${sales.length})</h3>${table(
      ["Lead", "Service", "Salesperson", "Amount", "Received", "Review"],
      sales.map((s) => [
        e(state.leads.find((l) => l.id === s.leadId)?.name || "Lead"),
        e(s.serviceName || s.plan),
        e(owner(s.salespersonId)),
        money(s.amount),
        money(s.received),
        button("detail", "Review purchase", s.leadId),
      ]),
    )}</section>` : "";
    const confirmed = `<section class="panel crm-panel"><h3>Confirmed service purchases</h3>${table(
      [
        "Lead",
        "Service",
        "Delivery leader",
        "Confirmed (IST)",
        "Received",
        "Pending",
        "Details",
      ],
      state.sales
        .filter((s) => s.confirmedAt)
        .map((s) => [
          e(state.leads.find((l) => l.id === s.leadId)?.name || "Lead"),
          e(s.serviceName || s.plan),
          e(s.deliveryOwner || s.nutritionist || "—"),
          when(s.confirmedAt),
          money(s.received),
          money(s.amount - s.received),
          button("detail", "Open", s.leadId),
        ]),
    )}</section>`;
    return {pending, confirmed};
  }
  function renderServices() {
    if (currentUser.role !== "admin") return;
    document.querySelector("#view-services").innerHTML =
      `<div class="crm-page-heading"><h2>Services</h2>${button("new-service", "+ Add service", "", "primary-button")}</div><section class="panel crm-panel">${table(
        [
          "Service",
          "Type",
          "Default price",
          "Months",
          "Delivery leader",
          "Status",
          "Actions",
        ],
        state.services.map((s) => [
          `<strong>${e(s.name)}</strong><small>${e(s.description)}</small>`,
          s.kind === "pdc" ? "PDC counselling" : "General service",
          money(s.price),
          e(s.months),
          e(s.deliveryOwner || "—"),
          s.active ? "Active" : "Archived",
          button("edit-service", "Edit", s.id),
        ]),
      )}<details class="crm-help"><summary>Service types and archiving</summary><p>PDC counselling purchases create a client and a monthly meeting schedule. CRM tracks general services, delivery leaders and payments. Archived services stay in reports and stop accepting new leads.</p></details></section>`;
  }
  function serviceForm(id) {
    const s = state.services.find((s) => s.id === id) || {
      kind: "general",
      months: 1,
      price: 0,
      active: true,
    };
    modal(
      id ? "Edit service" : "Add service",
      `<div class="crm-form-grid">${fields("Service name", input("name", s.name, "text", 'required maxlength="120"'))}${fields(
        "Service type",
        select(
          "kind",
          [
            { id: "general", name: "General service" },
            { id: "pdc", name: "PDC counselling with monthly meetings" },
          ],
          s.kind,
        ),
      )}${fields("Default price (₹)", input("price", s.price, "number", 'required min="0" max="100000000" step="0.01"'))}${fields("Default duration (months)", input("months", s.months, "number", 'required min="1" max="60"'))}${fields("Delivery leader / service owner", input("deliveryOwner", s.deliveryOwner, "text", 'maxlength="120"'))}${fields(
        "Status",
        select(
          "active",
          [
            { id: "true", name: "Active" },
            { id: "false", name: "Archived" },
          ],
          String(s.active),
        ),
      )}${fields("Description", `<textarea name="description" rows="3" maxlength="2000">${e(s.description)}</textarea>`)}</div>`,
      "Save service",
      async (b) => {
        b.active = b.active === "true";
        if (id) b.expectedUpdatedAt = s.updatedAt;
        await api(id ? `/api/services/${id}` : "/api/services", {
          method: id ? "PATCH" : "POST",
          body: JSON.stringify(b),
        });
        showToast("Service saved.");
      },
    );
  }
  function exportCSV(headers, rows, name) {
    const quote = (v) =>
      `"${String(v ?? "")
        .replace(/^[\s]*[=+@-]/, "'$&")
        .replaceAll('"', '""')}"`;
    download(
      "\uFEFF" +
        [headers, ...rows].map((r) => r.map(quote).join(",")).join("\r\n"),
      name,
      "text/csv;charset=utf-8",
    );
  }
  function parseCSV(text) {
    const rows = [];
    let row = [],
      field = "",
      quoted = false;
    text = text.replace(/^\uFEFF/, "");
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = !quoted;
      } else if (c === "," && !quoted) {
        row.push(field);
        field = "";
      } else if ((c === "\n" || c === "\r") && !quoted) {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field);
        if (row.some((v) => v.trim())) rows.push(row);
        row = [];
        field = "";
      } else field += c;
    }
    if (quoted) throw new Error("CSV has an unclosed quote.");
    row.push(field);
    if (row.some((v) => v.trim())) rows.push(row);
    if (rows.length < 2)
      throw new Error("Include a header and at least one lead.");
    const headers = rows.shift().map((h) => h.trim().toLowerCase());
    if (!headers.includes("name") || !headers.includes("phone"))
      throw new Error("CSV requires name and phone columns.");
    if (rows.length > 500) throw new Error("Import up to 500 leads at a time.");
    return rows.map((r, i) => {
      if (r.length !== headers.length)
        throw new Error(
          `CSV row ${i + 2} has ${r.length} columns; expected ${headers.length}.`,
        );
      return Object.fromEntries(headers.map((h, j) => [h, r[j].trim()]));
    });
  }
  function importLeadsForm() {
    let grid = [],
      headers = [];
    const columns = [
      "name",
      "phone",
      "city",
      "source",
      "notes",
      "sourcedetails",
    ];
    modal(
      "Import Excel / CSV leads",
      `<p>Use the first worksheet of an .xlsx file, or a CSV. Up to 500 rows, 1 MB. Map your columns before importing. Names and phone numbers are required; format mobile numbers as text in Excel.</p><div class="crm-form-grid">${fields(
        "Service",
        select(
          "serviceId",
          state.services.filter((s) => s.active),
          "pdc",
        ),
      )}${fields("Assign salesperson", `<select name="assignedTo"><option value="">Use automatic assignment / unassigned</option>${options(salespeople(), "")}</select>`)}${fields("Default source", input("source", "Excel"))}${fields("Excel or CSV file", '<input id="leadCSV" type="file" accept=".xlsx,.csv" required>')}</div><label class="crm-checkbox"><input type="checkbox" name="skipDuplicates" checked>Skip mobile numbers already present for this service</label><div id="importMapping"></div><div id="importPreview">Choose a file.</div>`,
      "Import leads",
      async (b) => {
        if (!grid.length) throw new Error("Choose a valid file.");
        if (b.map_name === "" || b.map_phone === "")
          throw new Error("Map name and phone columns.");
        const leads = grid.map((row) => {
          const v = Object.fromEntries(
            columns.map((c) => [
              c,
              b["map_" + c] === ""
                ? ""
                : String(row[Number(b["map_" + c])] || "").trim(),
            ]),
          );
          return {
            name: v.name,
            phone: v.phone,
            city: v.city,
            source: v.source || b.source,
            notes: v.notes,
            sourceDetails: v.sourcedetails,
            serviceId: b.serviceId,
            assignedTo: b.assignedTo,
          };
        });
        const r = await api("/api/leads/import", {
          method: "POST",
          body: JSON.stringify({
            leads,
            skipDuplicates: b.skipDuplicates === "on",
          }),
        });
        showToast(`${r.count} imported, ${r.skipped || 0} duplicates skipped.`);
      },
    );
    document.querySelector("#leadCSV").onchange = async (event) => {
      grid = [];
      headers = [];
      const preview = document.querySelector("#importPreview"),
        mapping = document.querySelector("#importMapping");
      mapping.innerHTML = "";
      try {
        const file = event.target.files[0];
        if (!file) return;
        if (file.size > 1000000) throw new Error("File must be under 1 MB.");
        if (file.name.toLowerCase().endsWith(".xlsx")) {
          const buffer = new Uint8Array(await file.arrayBuffer());
          let binary = "";
          for (const byte of buffer) binary += String.fromCharCode(byte);
          const r = await api("/api/operations/excel-preview", {
            method: "POST",
            body: JSON.stringify({ file: btoa(binary) }),
          });
          headers = r.headers;
          grid = r.rows;
        } else {
          const raw = await file.text();
          let row = [],
            value = "",
            quoted = false,
            all = [];
          for (let i = 0; i < raw.length; i++) {
            const c = raw[i];
            if (c === '"') {
              if (quoted && raw[i + 1] === '"') {
                value += '"';
                i++;
              } else quoted = !quoted;
            } else if (c === "," && !quoted) {
              row.push(value);
              value = "";
            } else if ((c === "\n" || c === "\r") && !quoted) {
              if (c === "\r" && raw[i + 1] === "\n") i++;
              row.push(value);
              if (row.some((x) => x.trim())) all.push(row);
              row = [];
              value = "";
            } else value += c;
          }
          if (quoted) throw new Error("CSV has an unclosed quote.");
          row.push(value);
          if (row.some((x) => x.trim())) all.push(row);
          headers = (all.shift() || []).map((x) =>
            x.replace(/^\uFEFF/, "").trim(),
          );
          grid = all;
          if (grid.some((r) => r.length !== headers.length))
            throw new Error("CSV rows have inconsistent columns.");
        }
        if (!grid.length || grid.length > 500 || headers.length > 40)
          throw new Error("Use a header and 1–500 rows, up to 40 columns.");
        const aliases = {
          name: ["name", "full name", "client name"],
          phone: ["phone", "mobile", "mobile number", "phone number"],
          city: ["city"],
          source: ["source"],
          notes: ["notes"],
          sourcedetails: ["sourcedetails", "campaign"],
        };
        mapping.innerHTML =
          '<h4>Map columns</h4><div class="crm-form-grid">' +
          columns
            .map((c) => {
              const i = headers.findIndex((h) =>
                aliases[c].includes(h.toLowerCase()),
              );
              return fields(
                c,
                `<select name="map_${c}"><option value="">Not mapped</option>${headers.map((h, j) => `<option value="${j}" ${i === j ? "selected" : ""}>${e(h)}</option>`).join("")}</select>`,
              );
            })
            .join("") +
          "</div>";
        preview.innerHTML = `<p>${grid.length} rows found. First 5 shown:</p>${table(
          headers,
          grid.slice(0, 5).map((r) => r.map(e)),
        )}`;
      } catch (err) {
        grid = [];
        preview.textContent = err.message;
      }
    };
  }

  const roleScope = {
    coach: "Only clients assigned to this coach are visible. Use Assign clients in Team or Profile & link in Client Monitoring.",
    salesperson: "Salespeople can access their assigned leads and their own sales activity.",
    finance: "Accounts staff can access financial records. Coaching notes and food photos stay private.",
    manager: "Operations managers can monitor all clients and manage coaching assignments.",
    nutritionist: "Nutritionists can access clients assigned to them as nutritionist or coach.",
    teamleader: "Team leaders can access their team’s sales and clients assigned to them for monitoring.",
    admin: "Admins have full access, including team accounts and permissions. You cannot downgrade an admin here.",
  };
  const memberFields = () =>
    fields("Name", input("name", "", "text", 'required maxlength="120"')) +
    fields("Email", input("email", "", "email", 'required autocomplete="off"'));
  const initialPassword = () => fields("Initial password",
    input("password", "", "password", 'required minlength="5" maxlength="200" autocomplete="new-password"'));

  function teamAccount(member) {
    if (currentUser.role !== "admin" || member?.role === "admin") return;
    const { roles, labels } = state.pageCatalog;
    const initialRole = member?.role || "coach";
    const choices = Object.keys(roleScope).map(id => ({
      id, name: id === "salesperson" ? "Sales (Salesperson)" : id === "finance" ? "Accounts (Finance)" : roleNames[id],
    }));
    modal(
      member ? "Permissions · " + member.name : "Add team member",
      `<div class="crm-form-grid team-login">
        ${member ? `<div class="team-email">Login email<strong>${e(member.email)}</strong></div>` : memberFields()}
        ${fields("Role", select("role", choices, initialRole))}
        ${member ? "" : initialPassword()}
      </div>
      <p id="teamScope"></p>
      <div class="team-access-title"><h4>Page permissions</h4><span id="teamAccessCount" role="status"></span></div>
      <div id="teamPages"></div>
      ${member ? "<p>Saving a change signs this member out. New permissions apply at the next login.</p>" : ""}`,
      member ? "Save permissions" : "Create account",
      async (data) => {
        const pages = selectedPages();
        if (!pages.length) throw new Error("Choose at least one page.");
        if (member && member.role === data.role && pages.length === member.pages.length &&
            pages.every(page => member.pages.includes(page))) {
          showToast("Permissions unchanged.");
          return;
        }
        const path = member ? "/api/users/" + member.id : "/api/users";
        await api(path, {
          method: member ? "PATCH" : "POST",
          body: JSON.stringify({ ...data, pages }),
        });
        showToast(member ? "Permissions saved." : "Team member created.");
      },
    );
    const form = document.querySelector("#crmModalForm");
    const role = form.elements.role;
    const panel = form.querySelector("#teamPages");
    const boxes = () => [...panel.querySelectorAll('[name="pages"]')];
    const selectedPages = () => boxes().filter(box => box.checked).map(box => box.value);
    const count = form.querySelector("#teamAccessCount");
    function updateCount() {
      const n = selectedPages().length;
      count.textContent = n ? `${n} of ${roles[role.value].length} selected` : "Choose at least one page";
      count.classList.toggle("team-empty", !n);
      form.querySelector("#crmFormError").textContent = "";
    }
    function renderPages() {
      const key = role.value;
      const available = roles[key];
      const selected = key === member?.role ? member.pages : state.pageCatalog.defaults[key];
      const fixed = key === "admin";
      const needsMonitor = key === "coach" || key === "manager";
      const groups = new Map();
      for (const id of available) {
        const group = id === "monitor" || id.startsWith("monitor-") ? "Client Monitoring" :
          ["crm", "sales-reports", "services"].includes(id) ? "Sales & CRM" :
          ["payments", "installments", "purchases", "commission"].includes(id) ? "Payment & Finance" : "Operations";
        const required = id === "monitor" && needsMonitor;
        const locked = fixed || required || (id.startsWith("monitor-") && !selected.includes("monitor"));
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(`<label><input type="checkbox" name="pages" value="${e(id)}"
          ${selected.includes(id) ? "checked" : ""} ${locked ? "disabled" : ""}>
          <span>${e(labels[id])}${required ? " <small>(required)</small>" : ""}</span></label>`);
      }
      form.querySelector("#teamScope").textContent = roleScope[key];
      panel.innerHTML = [...groups].map(([title, items]) =>
        `<fieldset><legend>${title}</legend><div class="team-page-grid">${items.join("")}</div></fieldset>`,
      ).join("") + (fixed ? `<label class="team-admin-confirm"><input type="checkbox" required>
        I confirm this account should have full admin access.</label>` : "");
      updateCount();
    }
    role.addEventListener("change", renderPages);
    panel.addEventListener("change", event => {
      if (event.target.value === "monitor") {
        for (const box of boxes().filter(b => b.value.startsWith("monitor-"))) {
          if (!event.target.checked) {
            box.dataset.restore = String(box.checked);
            box.checked = false;
          } else box.checked = box.dataset.restore === "true";
          box.disabled = !event.target.checked;
        }
      }
      updateCount();
    });
    renderPages();
  }

  async function copyLoginLink(member) {
    if (currentUser.role !== "admin" || !member?.active) return;
    const url = location.origin + location.pathname + "#login-" + member.role;
    const localOnly = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
    const note = localOnly ? " This link works only on this computer." : "";
    try {
      await navigator.clipboard.writeText(url);
      showToast("Login link copied." + note);
    } catch {
      const dialog = document.querySelector("#crmDialog");
      dialog.innerHTML = `<h3 id="crmDialogTitle">${e(roleNames[member.role])} login</h3>
        <p>Copy the selected link manually.${note}</p>
        <label>Login link<input readonly value="${e(url)}"></label>
        <div class="crm-dialog-footer">${button("close", "Close")}</div>`;
      dialog.showModal();
      dialog.querySelector("input").select();
    }
  }
  window.openCoachAssignments = async id => {
    const coach = state.users.find(u => u.id === id && u.active && u.role === "coach");
    if (!coach || !canView("team")) return;
    const list = await api("/api/coach-assignments");
    if (!canView("team")) return;
    const owners = new Map(state.users.map(u => [u.id,u.name]));
    const selected = new Set(list.filter(c => c.coachId === id).map(c => c.id));
    const changed = c => (c.coachId === id) !== selected.has(c.id);
    const moved = c => c.coachId && c.coachId !== id && selected.has(c.id);
    modal("Assign clients · " + coach.name, `
      <p>Only selected clients will be visible to this coach. Uncheck a client to remove access.</p>
      <div class="coach-search">
        <label>Search clients<input id="coachSearch" type="search" autocomplete="off" placeholder="Name or phone"></label>
        <label>Show<select id="coachFilter">
          <option value="all">All clients</option><option value="selected">Selected clients</option>
          <option value="free">No coach</option><option value="other">Other coaches</option>
        </select></label>
      </div>
      <div class="coach-clients" id="coachClients" role="group" aria-label="Client assignments"></div>
      <p id="coachCount" role="status"></p>`, "Save assignments", async () => {
      const changes = list.filter(changed).map(c => ({
        clientId:c.id, expectedCoachId:c.coachId, assigned:selected.has(c.id),
      }));
      if (!changes.length) return;
      const {updated} = await api("/api/coach-assignments", {
        method:"POST", body:JSON.stringify({ coachId:id, changes }),
      });
      showToast(updated === 1 ? "Client assignment updated." : updated + " client assignments updated.");
    });
    const form = document.querySelector("#crmModalForm");
    const search = form.querySelector("#coachSearch"), filter = form.querySelector("#coachFilter");
    const box = form.querySelector("#coachClients"), count = form.querySelector("#coachCount");
    const save = form.querySelector("[type=submit]");
    function updateCount() {
      const moves = list.filter(moved).length;
      save.disabled = !list.some(changed);
      count.textContent = selected.size + " of " + list.length + " selected" +
        (moves ? " · " + moves + (moves === 1 ? " client will move" : " clients will move") + " from another coach." : "");
    }
    function showList() {
      const term = search.value.trim().toLowerCase();
      const matches = list.filter(c => {
        if (term && !(c.name + " " + (c.phone || "")).toLowerCase().includes(term)) return false;
        if (filter.value === "selected") return selected.has(c.id);
        if (filter.value === "free") return !c.coachId;
        if (filter.value === "other") return c.coachId && c.coachId !== id;
        return true;
      });
      box.innerHTML = matches.map(c => {
        const label = !c.coachId ? "No coach" : c.coachId === id ? "Assigned here" : owners.get(c.coachId) || "Another coach";
        return `<label>
          <input type="checkbox" value="${e(c.id)}" aria-label="${e(c.name)}" ${selected.has(c.id) ? "checked" : ""}>
          <span>${e(c.name)}<small>${e([c.phone,c.status].filter(Boolean).join(" · "))}</small></span>
          <small>${e(label)}</small>
        </label>`;
      }).join("") || `<p>${list.length ? "No clients match this filter." : "Add a client in Operations to assign them here."}</p>`;
      updateCount();
    }
    box.onchange = ({target}) => {
      if (target.checked) selected.add(target.value);
      else selected.delete(target.value);
      updateCount();
    };
    search.oninput = filter.onchange = showList;
    search.onkeydown = event => { if (event.key === "Enter") event.preventDefault(); };
    showList();
    search.focus();
  };
  function renderTeam() {
    if (currentUser.role !== "admin") return document.querySelector("#view-team").replaceChildren();
    const members = state.users.map((u) => [
      `<strong>${e(u.name)}</strong><small>${e(u.email)}</small>`,
      `<div class="team-role">${e(roleNames[u.role])}${u.active ?
        `<button type="button" aria-label="Copy login link" title="Copy login link" data-crm="copy-login" data-id="${e(u.id)}">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
            <path d="M10 14l4-4m-1-4 2-2a4.2 4.2 0 0 1 6 6l-4 4a4.2 4.2 0 0 1-6 0m0 4-2 2a4.2 4.2 0 0 1-6-6l4-4a4.2 4.2 0 0 1 6 0"/>
          </svg></button>` : ""}</div>
        <small>${u.role === "admin" ? "Full access" : u.pages.length + " of " + state.pageCatalog.roles[u.role].length + " pages"}</small>`,
      `<span class="team-status ${u.active ? "enabled" : ""}">${u.active ? "Active" : "Disabled"}</span>`,
      `<div class="crm-row-actions team-actions">
        ${u.role !== "admin" ? button("permissions", "Permissions", u.id) : ""}
        ${u.active && u.role === "coach" ?
          `<button type="button" class="ghost-button" data-crm="assign-clients" data-id="${e(u.id)}">Assign clients <span aria-hidden="true">${e(u.assignedCount ?? 0)}</span></button>` : ""}
        ${button("reset-password", "Reset password", u.id)}
        ${u.id === currentUser.id ? "" : button("toggle-user", u.active ? "Disable" : "Enable", u.id)}
      </div>`,
    ]);
    document.querySelector("#view-team").innerHTML = `
      <div class="crm-page-heading"><div><h2>Team</h2><p>Manage individual logins, page permissions and coach assignments.</p></div>${button("new-user", "+ Add team member", "", "primary-button")}</div>
      <section class="panel crm-panel">
        ${table(["Team member", "Role", "Status", "Actions"], members)}
        <div class="crm-backup">
          <span>JSON backup includes leads, calls, purchases and clients. Back up the database separately to keep user accounts.</span>
          ${button("backup", "Export CRM & clients")}
        </div>
        <details class="crm-help">
          <summary>Connect CallFlow</summary>
          <p>Use your team email and password to sync leads, calls, notes and follow-ups. Confirm purchases in PDC after verifying payment.</p>
          <p>Connector URL <strong>${e(location.origin)}/api/callflow/</strong><br>Connector ID <strong>pdc-dashboard</strong></p>
        </details>
      </section>
      <details class="panel crm-panel crm-audit">
        <summary>Recent changes</summary>
        ${state.audit.length ? table(["Time (IST)", "Team member", "Change"], state.audit.map((a) =>
          [when(a.created_at), e(owner(a.actor_id)), e(a.action.replaceAll("_", " "))])) : "<p>No changes yet.</p>"}
      </details>`;
  }
  function download(data, name, type) {
    const link = document.createElement("a");
    const url = URL.createObjectURL(new Blob([data], { type }));
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  document.addEventListener("click", async (event) => {
    const demoButton = event.target.closest("[data-demo-detail]");
    if (demoButton) return demoLeadDetail(demoButton.dataset.demoDetail);
    const target = event.target.closest("[data-crm]");
    if (!target) return;
    event.preventDefault();
    const { crm: action, id } = target.dataset;
    const d = document.querySelector("#crmDialog");
    try {
      if (action === "close") {
        d.close();
        return;
      }
      if (
        [
          "new-lead",
          "edit-lead",
          "call",
          "sale",
          "detail",
          "new-user",
          "permissions",
          "new-salesperson",
          "new-service",
          "edit-service",
          "import-leads",
          "add-note",
          "add-payment",
          "cancel-sale",
          "reset-password",
          "change-password",
        ].includes(action)
      )
        d.close();
      if (action === "new-lead") leadForm();
      if (action === "edit-lead") leadForm(id);
      if (action === "call") callForm(id);
      if (action === "sale") saleForm(id);
      if (action === "detail") detail(id);
      if (action === "refresh") await refresh();
      if (action === "new-service") serviceForm();
      if (action === "edit-service") serviceForm(id);
      if (action === "import-leads") importLeadsForm();
      if (action === "report-tab") {
        reportTab = id;
        await loadReports();
      }
      if (action === "analytics-export") {
        const { headers, rows } = reportData();
        exportCSV(headers, rows, `pdc-${salesView.source === "demo" ? "demo-" : ""}${reportTab}-${salesView.month || today()}.csv`);
      }
      if (action === "add-note")
        modal(
          "Add activity note",
          fields(
            "What work was done?",
            '<textarea name="text" required maxlength="5000" rows="5"></textarea>',
          ),
          "Save note",
          async (b) => {
            await api(`/api/leads/${id}/notes`, {
              method: "POST",
              body: JSON.stringify(b),
            });
            showToast("Activity saved.");
          },
        );
      if (action === "cancel-sale")
        modal(
          "Cancel pending purchase",
          fields(
            "Reason",
            '<textarea name="reason" required maxlength="1000"></textarea>',
          ),
          "Cancel purchase",
          async (b) => {
            await api(`/api/leads/${id}/cancel-sale`, {
              method: "POST",
              body: JSON.stringify(b),
            });
            showToast("Pending purchase cancelled.");
          },
        );
      if (action === "add-payment") {
        const sale = state.sales.find((s) => s.leadId === id),
          requestId = crypto.randomUUID();
        modal(
          "Record payment",
          `<p>Pending balance: ${money(sale.amount - sale.received)}</p>${fields("Amount received (₹)", input("amount", "", "number", `required min="0.01" step="0.01" max="${sale.amount - sale.received}"`))}${fields("Payment reference / note", input("note", "", "text", 'required maxlength="1000"'))}`,
          "Save payment",
          async (b) => {
            await api(`/api/leads/${id}/payment`, {
              method: "POST",
              body: JSON.stringify({ ...b, requestId }),
            });
            showToast("Payment recorded.");
          },
        );
      }
      if (action.startsWith("period-")) {
        const period = action.slice("period-".length);
        if (salesView.month) {
          salesOverview.setPeriod(salesView,period);
          renderCRM();
        }
        await loadReports(salesOverview.dateRange(period));
      }
      if (action === "report-refresh") {
        if (salesView.source !== "demo") state = await api("/api/state");
        const from = document.querySelector("#reportFrom").value;
        const to = document.querySelector("#reportTo").value;
        if (to && from > to) throw new Error("From date must be before To date.");
        if (salesView.month) {
          const range = salesOverview.dateRange(salesView.period,salesView.month);
          if (range.from !== from || range.to !== to) salesOverview.setPeriod(salesView,"all");
          renderCRM();
        }
        await loadReports({from,to});
      }
      if (action === "confirm-sale") {
        if (
          !confirm(
            "Confirm that you have verified this purchase and payment? PDC services also create a counselling client.",
          )
        )
          return;
        target.disabled = true;
        await api(`/api/leads/${id}/confirm`, { method: "POST" });
        d.close();
        if (currentUser) await refresh();
        showToast("Purchase confirmed.");
      }
      if (action === "new-user") teamAccount();
      if (action === "copy-login") await copyLoginLink(state.users.find(u => u.id === id));
      if (action === "permissions") {
        const member = state.users.find(u => u.id === id);
        if (member) teamAccount(member);
      }
      if (action === "assign-clients" && currentUser.role === "admin")
        await window.openCoachAssignments(id);
      if (action === "new-salesperson")
        modal(
          "Add salesperson",
          `<div class="crm-form-grid">${memberFields()}<input type="hidden" name="role" value="salesperson">${initialPassword()}</div>
            <p>Salespeople sign in with their email and password. Change their page permissions in Team.</p>`,
          "Create account",
          async (b) => {
            await api("/api/users", {
              method: "POST",
              body: JSON.stringify(b),
            });
            showToast("Team member created.");
          },
        );
      if (action === "reset-password")
        modal(
          `Reset password · ${owner(id)}`,
          fields(
            "New password",
            input(
              "password",
              "",
              "password",
              'required minlength="5" autocomplete="new-password"',
            ),
          ),
          "Reset password",
          async (b) => {
            await api(`/api/users/${id}`, {
              method: "PATCH",
              body: JSON.stringify(b),
            });
            if (id === currentUser.id) {
              currentUser = null;
              applyAuthState();
            }
            showToast("Password reset. Existing sessions were signed out.");
          },
        );
      if (action === "change-password")
        modal(
          "Change my password",
          fields(
            "Current password",
            input(
              "currentPassword",
              "",
              "password",
              'required autocomplete="current-password"',
            ),
          ) +
            fields(
              "New password",
              input(
                "password",
                "",
                "password",
                'required minlength="5" autocomplete="new-password"',
              ),
            ),
          "Change password",
          async (b) => {
            await api("/api/auth/password", {
              method: "POST",
              body: JSON.stringify(b),
            });
            currentUser = null;
            applyAuthState();
            showToast("Password changed. Log in with your new password.");
          },
        );
      if (action === "toggle-user") {
        const u = state.users.find((u) => u.id === id);
        if (
          !confirm(`${u.active ? "Disable" : "Enable"} access for ${u.name}?`)
        )
          return;
        await api(`/api/users/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ active: !u.active }),
        });
        await refresh();
      }
      if (action === "backup")
        download(
          JSON.stringify(await api("/api/backup"), null, 2),
          `pdc-crm-backup-${today()}.json`,
          "application/json",
        );
      if (action === "migrate") {
        const old = legacyClientBackup();
        download(
          JSON.stringify(old, null, 2),
          `pdc-browser-backup-${today()}.json`,
          "application/json",
        );
        await api("/api/clients/migrate", {
          method: "POST",
          body: JSON.stringify({ clients: old }),
        });
        await refresh();
        showToast("Existing clients imported. Browser backup preserved.");
      }
      if (action === "report-export") {
        const escape = (v) =>
          `"${String(v)
            .replace(/^[=+@-]/, "'$&")
            .replaceAll('"', '""')}"`;
        const headings = [
          "Salesperson",
          "Assigned leads",
          "Call attempts",
          "Connected calls",
          "No answer",
          "Switched off",
          "Invalid number",
          "Connection rate %",
          "Connected leads",
          "Buyers",
          "Service value",
          "Received",
          "Pending",
          "Follow-ups due",
          "Lead conversion %",
          "Call conversion %",
        ];
        download(
          [
            headings,
            ...reports.map((r) => [
              r.name,
              r.assigned,
              r.attempts,
              r.connectedCalls,
              r.noAnswer,
              r.switchedOff,
              r.invalidNumber,
              r.connectionRate.toFixed(1),
              r.connected,
              r.buyers,
              r.revenue,
              r.received,
              r.pending,
              r.due,
              r.leadConversion.toFixed(1),
              r.callConversion.toFixed(1),
            ]),
          ]
            .map((row) => row.map(escape).join(","))
            .join("\r\n"),
          `pdc-sales-report-${today()}.csv`,
          "text/csv",
        );
      }
    } catch (error) {
      toast(error);
    } finally {
      target.disabled = false;
    }
  });
  async function init() {
    try {
      await meetingPlanReady;
      const status = await api("/api/auth/status");
      if (!status.configured) {
        document
          .querySelector("#loginTitle")
          .insertAdjacentHTML(
            "afterend",
            '<p class="crm-login-message">Admin setup is required. Configure ADMIN_EMAIL and ADMIN_PASSWORD in Coolify, then restart the app.</p>',
          );
        applyAuthState();
        return;
      }
      await refresh();
    } catch (error) {
      applyAuthState();
      if (!error.message.includes("log in")) toast(error);
    }
  }
  window.addEventListener("pdc:view", (event) => {
    if (event.detail !== "view-crm" && selectedLeadIds) selectSalesGroup?.();
    if (event.detail === "view-monitor")
      window.monitorRefresh?.().catch(toast);
    if (
      currentUser &&
      [
        "view-crm",
        "view-sales-reports",
        "view-services",
        "view-team",
        "view-operations",
        "view-purchases",
        "view-commission",
        "view-payments",
      ].includes(event.detail) &&
      !refreshing
    )
      refresh().catch(toast);
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && currentUser) refresh().catch(toast);
  });
  window.addEventListener("unhandledrejection", (event) => {
    toast(event.reason);
  });
  init();
})();
