import {salesSummary, salesMonthRange, statusOf} from "./sales-summary.js?v=queues1";

const statusTypes = [
  ["pending", "Pending – Never Contacted", "No call attempt or contact has been recorded."],
  ["notConnected", "Not Connected", "A call was attempted without a connection, or the number was marked invalid."],
  ["decision", "Contacted – Decision Pending", "The lead was reached and has not yet made a decision."],
  ["interested", "Interested", "The lead has expressed interest."],
  ["highlyInterested", "Highly Interested", "The lead is a high-priority prospect or has received a proposal."],
  ["paymentPending", "Converted – Payment Pending", "A purchase has an unpaid balance or is awaiting confirmation."],
  ["fullyPaid", "Converted – Fully Paid", "The purchase is confirmed and the full amount has been received."],
  ["notInterested", "Not Interested", "The lead has declined the offer."],
];
const performanceRows = [
  ["pendingLeads","Pending Leads"], ["contactedLeads","Leads Contacted"],
  ["totalCalls","Total Calls"], ["talkSeconds","Talk Time"],
  ["completedFollowups","Follow-ups Completed"], ["overdueFollowups","Overdue Follow-ups"],
  ["convertedClients","Conversions"], ["bookedRevenue","Revenue Booked"],
  ["amountReceived","Payment Received"], ["pendingPayment","Payment Pending"],
];
const reportNames = {
  leadStatus:"2. Complete Lead Status", salespersonPerformance:"3. Salesperson Performance",
  productBusiness:"4. Product-Wise Business", leadSources:"5. Lead Source Report",
};

const sections = [
  ["Lead Management", ["pendingLeads","newLeads","contactedLeads","highlyInterested"]],
  ["Calling & Productivity", ["totalCalls","connectedCalls","talkSeconds","connectionRate"]],
  ["Follow-up Management", ["completedFollowups","overdueFollowups"]],
  ["Sales & Payment", ["convertedClients","bookedRevenue","amountReceived","pendingPayment"]],
];
const lpKeys=["dueLeads","freshLeads","dueReminders","scheduledReminders","totalLeads","ringing"];
const labels = {
  dueLeads:"Due Leads",freshLeads:"Leads",dueReminders:"Due Follow-up",scheduledReminders:"Follow-up",totalLeads:"Total Leads",ringing:"Ringing",
  pendingLeads:"Pending Leads", newLeads:"New Leads", contactedLeads:"Contacted Leads", highlyInterested:"Highly Interested",
  totalCalls:"Total Calls", connectedCalls:"Connected Calls", talkSeconds:"Total Talk Time", connectionRate:"Call Connection Rate",
  completedFollowups:"Completed Follow-ups", overdueFollowups:"Overdue Follow-ups", convertedClients:"Converted Clients",
  bookedRevenue:"Booked Revenue", amountReceived:"Amount Received", pendingPayment:"Pending Payment",
};
const descriptions = {
  dueLeads:"Created at least 4 hours ago",freshLeads:"Created within 4 hours",
  dueReminders:"Pending reminders due now or earlier",scheduledReminders:"Upcoming reminders",
  totalLeads:"All leads created in the selected period",ringing:"Unanswered calls in the three-day retry window",
  pendingLeads:"Open leads with no recorded contact attempt.",
  newLeads:"Leads created in the selected period.",
  contactedLeads:"Leads with a connected call or a stage indicating contact.",
  highlyInterested:"Open leads with a proposal or a high priority after contact.",
  totalCalls:"All call attempts during the selected period, including unanswered calls.",
  connectedCalls:"Calls logged as connected in the selected period.",
  talkSeconds:"Recorded duration of connected calls.",
  connectionRate:"Connected calls divided by all attempts, shown as a percentage.",
  completedFollowups:"Follow-ups recorded as complete in the selected period.",
  overdueFollowups:"Open leads whose scheduled follow-up time has passed.",
  convertedClients:"Distinct buyers on confirmed purchases. Multiple purchases by one buyer count once.",
  bookedRevenue:"Total value of purchases confirmed in the selected period.",
  amountReceived:"Payments collected so far against those confirmed purchases.",
  pendingPayment:"Booked revenue less the amount received so far.",
};
const inr = new Intl.NumberFormat("en-IN", {style:"currency",currency:"INR",minimumFractionDigits:0,maximumFractionDigits:2});
const periods = {today:"Today",yesterday:"Yesterday",custom:"Custom date",week:"This week",month:"This month",monthly:"Monthly",last30:"Last 30 days",all:"All time"};
export function dateRange(period,month,now=new Date()) {
  if (period==="monthly") return salesMonthRange(month,now);
  if (period==="all") return {};
  const to=salesMonthRange("",now).to;
  const date=new Date(to+"T00:00:00Z");
  if (period==="yesterday") {
    date.setUTCDate(date.getUTCDate()-1);
    const day=date.toISOString().slice(0,10);
    return {from:day,to:day};
  }
  if (period==="month") date.setUTCDate(1);
  if (period==="week") date.setUTCDate(date.getUTCDate() - (date.getUTCDay()+6)%7);
  if (period==="last30") date.setUTCDate(date.getUTCDate()-29);
  return {from:date.toISOString().slice(0,10),to};
}
export function selectedRange(ui) {
  return ui.period==="custom" ? ui.custom : dateRange(ui.period,ui.month);
}
export function setPeriod(ui,period,month="",custom) {
  ui.reportDates=null;
  ui.custom=period==="custom" ? custom || dateRange("today") : null;
  ui.month=period==="monthly" ? salesMonthRange(month).from.slice(0,7) : "";
  ui.period=period;
  ui.drill=ui.key=ui.status="";
}
export function monthInput(id,month) {
  return `<input id="${id}" class="sales-month" aria-label="Report month" type="month"
    placeholder="YYYY-MM" max="${salesMonthRange().from.slice(0,7)}" value="${month}">`;
}
export function bindMonthInput(field,ui,onChange) {
  function apply() {
    field.onblur=null;
    if (field.validity.badInput || (!field.value && field.id==="salesMonth")) {
      field.value=ui.month;
      return;
    }
    if (field.value===ui.month) return;
    try { setPeriod(ui,field.value ? "monthly" : "all",field.value); }
    catch (error) {
      field.value=ui.month;
      showToast(error.message);
      return;
    }
    onChange();
  }
  field.onchange=()=>{
    // Native month inputs emit a change for each digit of a typed year (0002, 0020, …).
    if (document.activeElement===field && (field.validity.badInput || field.value.startsWith("0")))
      field.onblur=apply;
    else apply();
  };
}
export function monthLabel(month) {
  return month ? new Date(month+"-01T00:00:00Z").toLocaleDateString("en-IN",{
    month:"short",year:"numeric",timeZone:"UTC",
  }) : "";
}
// An in-month call or sale can belong to a lead created in a prior month.
export function leadStatusName(lead,sale,calls) {
  const status=statusOf(lead,sale,calls.length>0,calls.some(c=>c.outcome==="Connected"));
  return statusTypes.find(([key])=>key===status)[1];
}
function format(key,value) {
  if (value==null) return "—";
  if (key==="connectionRate") return value.toFixed(1)+"%";
  if (key==="talkSeconds") {
    const h=Math.floor(value/3600), m=Math.floor(value%3600/60), s=value%60;
    return [h && h+"h",m && m+"m",s && s+"s"].filter(Boolean).join(" ") || "0s";
  }
  if (["bookedRevenue","amountReceived","pendingPayment"].includes(key)) return inr.format(value);
  return value.toLocaleString("en-IN");
}
const select=(id,label,values,selected)=>`<select aria-label="${label}" id="${id}">
  ${Object.entries(values).map(([key,name])=>`<option value="${escapeHtml(key)}" ${key===selected?"selected":""}>${escapeHtml(name)}</option>`).join("")}
</select>`;

// Keep exact amounts on non-round values and provide the full INR amount on hover.
function cell(key,value) {
  if (value == null) return "—";
  if (key==="talkSeconds") {
    const minutes=Math.floor(value/60), seconds=value%60;
    return [minutes && minutes+"m",seconds && seconds+"s"].filter(Boolean).join(" ") || "0m";
  }
  if (["bookedRevenue","amountReceived","pendingPayment"].includes(key) && value>=5000 && value%1000===0)
    return `₹${(value/1000).toLocaleString("en-IN")}K`;
  return format(key,value);
}

function statusList(rows,active,lp) {
  return `<div id="salesStatuses">${statusTypes.filter(([key])=>!lp || key!=="fullyPaid").map(([key,label,help])=>{
    if (lp && key==="paymentPending") { label="Won"; help="Won in CFL. Payment details unavailable."; }
    const row=rows.find(item=>item.key===key);
    const count=row.ids.length;
    const selected=active===key;
    const action=`aria-pressed="${selected}" aria-controls="crmLeadRows" title="${help}"`;
    return `<div class="sales-status-row">
      <button type="button" data-sales-status="${key}" ${action}>
        <span>${label}</span><strong>${count.toLocaleString("en-IN")}</strong>
      </button>
    </div>`;
  }).join("")}</div>`;
}

function reportTable(id,section,headings,body,footer="") {
  return `<div class="crm-table-wrap sales-table-wrap" role="region" aria-labelledby="${section}Title" tabindex="0">
    <table class="sales-table" id="${id}" aria-labelledby="${section}Title">
      <thead><tr>${headings.map(name=>`<th scope="col">${escapeHtml(name)}</th>`).join("")}</tr></thead>
      <tbody>${body}</tbody>${footer}
    </table></div>`;
}
function performanceTable(people,renderCell,lp) {
  if (!people.length) return '<p class="sales-empty">No salesperson activity yet.</p>';
  const body=(lp ? performanceRows.slice(0,4) : performanceRows).map(([key,label])=>
    `<tr><th scope="row">${label}</th>${people.map((person,index)=>
      renderCell("people",index,person,key,label)
    ).join("")}</tr>`
  ).join("");
  return reportTable("salesPeople","salespersonPerformance",["Parameters",...people.map(p=>p.name)],body);
}
function businessTable(report,kind,renderCell) {
  const rows=report.breakdown[kind];
  if (!rows.length) return '<p class="sales-empty">No leads or confirmed purchases in this period.</p>';
  const products=kind==="products";
  const columns=[["leads","Leads"],["convertedClients","Converted"],["amountReceived",products?"Received":"Revenue Received"]];
  if (products) columns.push(["pendingPayment","Pending"]);
  const tr=(row,index)=>`<tr><th scope="row">${escapeHtml(row.name)}</th>${columns.map(([key,label])=>
    renderCell(kind,index,row,key,label)
  ).join("")}</tr>`;
  const headings=[products?"Product":"Lead Source",...columns.map(([,label])=>label)];
  const body=rows.map(tr).join("");
  if (!products) return reportTable("salesSources","leadSources",headings,body);
  // Overall conversions count a buyer once, including purchases across products.
  const totals={name:"Total",leads:report.newLeads,convertedClients:report.convertedClients,
    amountReceived:report.amountReceived,pendingPayment:report.pendingPayment};
  return reportTable("salesProducts","productBusiness",headings,body,`<tfoot>${tr(totals,null)}</tfoot>`);
}
function breakdownPanels(report,active,drills,month,lp) {
  const {status,people,drilldowns}=report.breakdown;
  function renderCell(kind,index,row,key,metric) {
    const value=row[key];
    if (value==null) return "<td>—</td>";
    const total=index===null;
    const entry=total ? null : drilldowns[kind][index];
    const ids=total ? report.groups[key==="leads"?"newLeads":key] : entry.groups[key];
    const name=total ? "All products" : row.name;
    const shown=cell(key,value);
    const label=[name,metric,shown].join(" · ");
    // DOM indices stay local to a render. Stable keys preserve the right selection after refresh.
    const token=JSON.stringify([kind,entry?.id ?? null,key]);
    const pos=drills.push({token,label,ids,key,contributions:entry?.contributions?.[key]})-1;
    const hint=escapeHtml(`View leads for ${name} · ${metric} · ${format(key,value)}`);
    return `<td><button type="button" data-sales-drill="${pos}" aria-label="${hint}" title="${hint}"
      aria-controls="crmLeadRows" aria-pressed="false">${shown}</button></td>`;
  }
  const panels={
    leadStatus:statusList(status,active,lp),
    salespersonPerformance:performanceTable(people,renderCell,lp),
    productBusiness:businessTable(report,"products",renderCell),
    leadSources:businessTable(report,"sources",renderCell),
  };
  return `<div class="sales-details">${Object.entries(panels).filter(([id])=>!lp || ["leadStatus","salespersonPerformance"].includes(id)).map(([id,html])=>
    `<section id="${id}" class="sales-report" aria-labelledby="${id}Title">
      <h3 id="${id}Title" tabindex="-1">${reportNames[id]}${month ? `<small>${month}</small>` : ""}</h3>${html}
    </section>`
  ).join("")}</div>`;
}

// Every status, metric and detail uses the same isolated set of records.
export function mountSalesOverview(root,state,ui,onGroup,onPeriodChange=()=>{}) {
  const drills=[];
  const canFilter = state.lp || ["admin", "teamleader"].includes(state.user?.role);
  const people = canFilter
    ? state.users.filter(user => user.role === "salesperson").sort((a,b) => a.name.localeCompare(b.name))
    : [];
  const owners = Object.fromEntries([["", "All salespeople"], ...people.map(({id,name}) => [id,name])]);
  if (!Object.hasOwn(owners, ui.owner)) ui.owner = "";
  let report, periodLabel;
  function updateSelection(move=false) {
    const status=report.breakdown.status.find(item=>item.key===ui.status);
    const drill=drills.find(item=>item.token===ui.drill);
    if (!drill) ui.drill="";
    const ids=drill?.ids ?? status?.ids ?? report.groups[ui.key];
    const label=drill?.label ?? (status ? statusTypes.find(([key])=>key===ui.status)[1] : labels[ui.key]);
    for (const b of root.querySelectorAll("button[aria-pressed]")) {
      const {salesKey,salesStatus,salesDrill}=b.dataset;
      const active=salesDrill!==undefined ? drills[salesDrill]===drill
        : salesKey===ui.key || salesStatus===ui.status;
      b.setAttribute("aria-pressed",String(active));
    }
    const statuses=report.breakdown.status.map(({key,ids})=>({
      id:key,name:statusTypes.find(([id])=>id===key)[1],ids,
    }));
    onGroup(label,ids,move,statuses,drill,periodLabel && !["dueReminders","scheduledReminders","ringing"].includes(ui.key) ? report.groups.newLeads : null,periodLabel);
  }
  function render(keepToolbar=false) {
    drills.length=0;
    const range=selectedRange(ui);
    const dates=range.from===range.to ? range.from : range.from+" – "+range.to;
    periodLabel=ui.month ? monthLabel(ui.month) : ui.period==="all" ? "" :
      ui.period==="custom" ? dates : periods[ui.period]+" · "+dates;
    report=salesSummary(state,{...range,filterByCreation:!!periodLabel,owner:ui.owner});
    const metric = key=>{
      const enabled=report[key]!=null && report.groups?.[key]?.length;
      const description=lpKeys.includes(key) ? (report[key]==null ? "Unavailable in CFL feed" : descriptions[key]) : key==="pendingLeads"?"Not yet contacted":key==="newLeads"?"Received in selected period":
        key==="completedFollowups" && report[key]==null ? "Not tracked in PDC" : "";
      const tag=enabled?"button":"div";
      const action=enabled?`type="button" aria-pressed="${ui.key===key}" aria-controls="crmLeadRows"`:"";
      return `<${tag} class="sales-stat" data-sales-key="${key}" ${action} title="${descriptions[key]}">
        <span>${labels[key]}</span><strong>${format(key,report[key])}</strong>
        ${description?`<small>${description}</small>`:""}
      </${tag}>`;
    };
    root.dataset.source=ui.source;
    if (!keepToolbar) {
      root.innerHTML=`<div class="sales-toolbar">
        <b>${state.lp ? "CFL · LP" : "PDC CRM"}</b>
        ${select("salesPeriod","Overview period",periods,ui.period)}
        ${ui.custom ? `<form id="salesDates" class="sales-dates">
          <label>From <input type="date" class="sales-month" name="from" required max="${dateRange("today").to}" value="${range.from}"></label>
          <label>To (optional) <input type="date" class="sales-month" name="to" max="${dateRange("today").to}" value="${range.to===range.from ? "" : range.to}"></label>
          <button type="submit" class="ghost-button">Apply dates</button>
          <small>Leave To blank for one day.</small>
        </form>` : ""}
        ${ui.month ? monthInput("salesMonth",ui.month) : ""}
        ${people.length ? select("salesOwner","Overview salesperson",owners,ui.owner) : ""}
        ${select("salesJump","Jump to report",{"":"Jump to…",...(state.lp ? {leadStatus:reportNames.leadStatus,salespersonPerformance:reportNames.salespersonPerformance} : reportNames),salesLeads:state.lp ? "LP leads" : "PDC leads"},"")}
        <small>${periodLabel ? "Status by lead creation date · Activity by event date (IST)" :
          "Current lead status · Activity in IST"}</small>
      </div><div class="sales-results"></div>`;
      const form=root.querySelector("#salesDates");
      if (form) {
        const {from,to}=form.elements;
        const validate=()=>to.setCustomValidity(to.value && to.value<from.value ? "Choose an end date on or after From." : "");
        form.oninput=validate;
        form.onsubmit=event=>{
          event.preventDefault();
          validate();
          if (!form.reportValidity()) return;
          setPeriod(ui,"custom","",{from:from.value,to:to.value || from.value});
          render(true);
          onPeriodChange();
        };
      }
      if (ui.month) bindMonthInput(root.querySelector("#salesMonth"),ui,()=>{ render(true); onPeriodChange(); });
    }
    root.querySelector(".sales-results").innerHTML=`<div class="sales-sections">${sections.filter(([label])=>!state.lp || !["Sales & Payment","Follow-up Management"].includes(label)).map(([heading,keys])=>`
        <section class="sales-block"><h3>${heading}</h3><div class="sales-grid">${(state.lp && heading==="Lead Management" ? lpKeys : keys).map(metric).join("")}</div></section>
      `).join("")}</div>
      <details class="crm-help"><summary>How these figures are calculated</summary>
        ${state.lp ? `<p>Due Leads are at least four hours old. Leads are newer. Total Leads includes both. The period uses creation dates for leads and reminder dates for follow-ups. A lead can have both a due and an upcoming reminder. A connected call clears earlier reminders.</p>
        <p>Ringing includes unanswered calls until the third day's attempt or the end of that day (IST). The period must include today or the latest attempt. Select a count to see matching leads.</p>` : `
        <p>${periodLabel ? "Status and overdue follow-ups cover leads created in the selected period. Calls, completed follow-ups and confirmed purchases use their own dates, including activity on older leads." :
          "Lead status and overdue follow-ups reflect the current workload. The period covers new leads, call attempts and confirmed purchases."} Talk time uses recorded connected calls. Buyers are counted once per mobile number. Payments include all receipts for purchases confirmed in this period.</p>
        <p>Select a status or any number in the tables to see matching leads. Each lead appears once, even after multiple calls. Each lead has one current status. Unsuccessful attempts are listed under Not Connected, deferred leads under Decision Pending and purchases awaiting approval under Payment Pending.</p>
        <p>Product and source reports count new leads and confirmed conversions in the period. A buyer may convert for several products but counts once in the total. ${"PDC stores the next follow-up date only, so completed follow-ups show a dash."}</p>`}</details>
      ${breakdownPanels(report,ui.status,drills,periodLabel,state.lp)}`;
    updateSelection();
  }
  root.onchange=event=>{
    const {id,value}=event.target;
    if (id==="salesJump") {
      const target=document.getElementById(value+"Title");
      event.target.value="";
      target?.focus({preventScroll:true});
      target?.scrollIntoView({block:"start"});
      return;
    }
    if (id==="salesOwner") {
      ui.owner=value;
      ui.drill=ui.key=ui.status="";
      render(true);
      return;
    }
    if (id!=="salesPeriod") return;
    setPeriod(ui,value);
    render();
    onPeriodChange();
    root.querySelector("#"+id)?.focus({preventScroll:true});
  };
  root.onclick=event=>{
    const button=event.target.closest("button[data-sales-key],button[data-sales-status],button[data-sales-drill]");
    if(!button) return;
    const {salesKey,salesStatus,salesDrill}=button.dataset;
    ui.drill=drills[salesDrill]?.token || "";
    ui.key=salesKey || "";
    ui.status=salesStatus || "";
    updateSelection(true);
  };
  render();
  return (status="") => {
    ui.drill=ui.key="";
    ui.status=status;
    updateSelection(Boolean(status));
  };
}
