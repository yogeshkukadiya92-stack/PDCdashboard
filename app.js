let zohoState = { configured: false, documents: [] };
const sheetUrlStorageKey = "pdc-dashboard-sheet-web-app-url";
const authStorageKey = "pdc-dashboard-authenticated";
const authSessionKey = "pdc-dashboard-session-authenticated";
let currentUser = null;
const roleNames = {admin:"Admin", coach:"Coach", salesperson:"Sales", finance:"Accounts",
  manager:"Operations manager", teamleader:"Team leader", nutritionist:"Nutritionist"};
function canView(page) {
  return !!currentUser?.pages?.includes(page);
}
let clientServerSnapshot = [];
const legacyStorageKeys = [];
const renewalReminderWindowDays = 20;

function createId() {
  if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeNutritionist(value) {
  const text = String(value || "")
    .trim()
    .toLowerCase();
  if (["nilesh", "nilesh lakhani", "dt nilesh lakhani"].includes(text))
    return "Dt Nilesh Lakhani";
  if (["", "luv", "luv patel", "dr luv patel"].includes(text))
    return "Dr Luv Patel";
  return String(value).trim();
}


let clients = [];
let selectedClientId = clients[0]?.id || "";
let lastSavedClientId = "";

const elements = {
  todayLabel: document.querySelector("#todayLabel"),
  totalClients: document.querySelector("#totalClients"),
  monthMeetings: document.querySelector("#monthMeetings"),
  pendingAmount: document.querySelector("#pendingAmount"),
  dueSoonCount: document.querySelector("#dueSoonCount"),
  overviewNutritionist: document.querySelector("#overviewNutritionist"),
  nutritionistTotalClients: document.querySelector("#nutritionistTotalClients"),
  nutritionistActiveClients: document.querySelector(
    "#nutritionistActiveClients",
  ),
  nutritionistOldClients: document.querySelector("#nutritionistOldClients"),
  nutritionistMonthMeetings: document.querySelector(
    "#nutritionistMonthMeetings",
  ),
  nutritionistClientTitle: document.querySelector("#nutritionistClientTitle"),
  nutritionistClientList: document.querySelector("#nutritionistClientList"),
  shareNutritionistMeetingsButton: document.querySelector(
    "#shareNutritionistMeetingsButton",
  ),
  clientForm: document.querySelector("#clientForm"),
  clientId: document.querySelector("#clientId"),
  clientName: document.querySelector("#clientName"),
  clientServiceName: document.querySelector("#clientServiceName"),
  phone: document.querySelector("#phone"),
  planMonths: document.querySelector("#planMonths"),
  serviceAmount: document.querySelector("#serviceAmount"),
  receivedAmount: document.querySelector("#receivedAmount"),
  nutritionist: document.querySelector("#nutritionist"),
  paymentMode: document.querySelector("#paymentMode"),
  startDate: document.querySelector("#startDate"),
  endDate: document.querySelector("#endDate"),
  meetingDate: document.querySelector("#meetingDate"),
  followUpDate: document.querySelector("#followUpDate"),
  status: document.querySelector("#status"),
  notes: document.querySelector("#notes"),
  clientTable: document.querySelector("#clientTable"),
  reminderList: document.querySelector("#reminderList"),
  clientBucketList: document.querySelector("#clientBucketList"),
  searchInput: document.querySelector("#searchInput"),
  statusFilter: document.querySelector("#statusFilter"),
  detailClientSelect: document.querySelector("#detailClientSelect"),
  detailSummary: document.querySelector("#detailSummary"),
  meetingHistory: document.querySelector("#meetingHistory"),
  meetingProgress: document.querySelector("#meetingProgress"),
  paymentForm: document.querySelector("#paymentForm"),
  paymentDate: document.querySelector("#paymentDate"),
  paymentAmount: document.querySelector("#paymentAmount"),
  paymentEntryMode: document.querySelector("#paymentEntryMode"),
  paymentNote: document.querySelector("#paymentNote"),
  paymentHistory: document.querySelector("#paymentHistory"),
  installmentTotal: document.querySelector("#installmentTotal"),
  paymentDonut: document.querySelector("#paymentDonut"),
  collectionPercent: document.querySelector("#collectionPercent"),
  collectionText: document.querySelector("#collectionText"),
  ledgerList: document.querySelector("#ledgerList"),
  sheetWebAppUrl: document.querySelector("#sheetWebAppUrl"),
  syncStatus: document.querySelector("#syncStatus"),
  formStatus: document.querySelector("#formStatus"),
  saveProof: document.querySelector("#saveProof"),
  toast: document.querySelector("#toast"),
  loginForm: document.querySelector("#loginForm"),
  loginEmail: document.querySelector("#loginEmail"),
  loginPassword: document.querySelector("#loginPassword"),
  rememberLogin: document.querySelector("#rememberLogin"),
  passwordToggle: document.querySelector("#passwordToggle"),
  forgotPasswordButton: document.querySelector("#forgotPasswordButton"),
};

function isAuthenticated() {
  return Boolean(currentUser);
}
function showLoginRole() {
  const key = location.hash.startsWith("#login-") ? location.hash.slice(7) : "";
  const role = Object.hasOwn(roleNames,key) ? key : "";
  document.querySelector("#loginRole").value = role;
  document.querySelector("#loginTitle").textContent = role ? roleNames[role] + " login" : "Login";
}
function applyAuthState() {
  if (!currentUser && document.body.classList.contains("is-authenticated")) {
    closeDashboardMenus();
    closeClientEditor();
    window.closeCheckin?.();
    window.monitorReset?.();
    window.meetingsReset?.();
    window.closePdcTools?.();
    window.operationsReset?.();
    window.resetCRMAccess?.();
    clients = [];
    clientServerSnapshot = [];
    zohoState = { configured: false, documents: [] };
    selectedClientId = "";
    elements.paymentForm.reset();
    elements.searchInput.value = "";
    elements.statusFilter.selectedIndex = 0;
    document.querySelector("#homeAccount").textContent = "";
    document.querySelector("#accountName").textContent = "";
    document.querySelector("#signedInUser").textContent = "";
    render();
    document.querySelector("#crmDialog").close();
    cashReceiptDialog.close();
    document.querySelector("#dashboardHome").hidden = true;
    document.querySelector(".sidebar").hidden = true;
    document.querySelector(".app-shell").hidden = true;
    delete document.body.dataset.role;
    history.replaceState(null, "", "#home");
  }
  if (!currentUser) showLoginRole();
  document.body.classList.remove("auth-pending");
  document.body.classList.toggle("is-authenticated", isAuthenticated());
  if (window.lucide) lucide.createIcons();
}
async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && currentUser) {
      currentUser = null;
      applyAuthState();
    }
    throw new Error(data.error || "Unable to complete the request.");
  }
  return data;
}
async function handleLogin(event) {
  event.preventDefault();
  const button = elements.loginForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    const role = document.querySelector("#loginRole").value;
    const {user} = await api("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({
        email: elements.loginEmail.value.trim(),
        password: elements.loginPassword.value,
        remember: elements.rememberLogin.checked,
        ...(role ? {role} : {}),
      }),
    });
    elements.loginPassword.value = "";
    const first = role && role !== "admin" && sectionLinks.find(link => user.pages.includes(link.dataset.view.slice(5)));
    history.replaceState(null, "", first ? first.hash : "#home");
    await window.crmRefresh();
  } catch (error) {
    showToast(error.message);
  } finally {
    button.disabled = false;
  }
}
async function logoutDashboard() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch (error) {
    showToast(error.message);
    return;
  }
  currentUser = null;
  clients = [];
  clientServerSnapshot = [];
  elements.loginPassword.value = "";
  applyAuthState();
}
function togglePasswordVisibility() {
  const shouldShow = elements.loginPassword.type === "password";
  elements.loginPassword.type = shouldShow ? "text" : "password";
  elements.passwordToggle.setAttribute(
    "aria-label",
    shouldShow ? "Hide password" : "Show password",
  );
  elements.passwordToggle.setAttribute(
    "title",
    shouldShow ? "Hide password" : "Show password",
  );
  elements.passwordToggle.innerHTML = `<i data-lucide="${shouldShow ? "eye-off" : "eye"}"></i>`;
  if (window.lucide) lucide.createIcons();
}

function handleForgotPassword() {
  showToast("Please contact the PDC admin to reset your dashboard password.");
}

function mergeClientLists(existingClients, incomingClients) {
  const byIdentity = new Map(existingClients.map(client => [client.id, client]));
  const identityFor = (client) => {
    const phone = String(client.phone || "").replace(/\D/g, "");
    return (
      `${phone}|${String(client.name || "")
        .trim()
        .toLowerCase()}|${String(client.startDate || "").trim()}`
    );
  };

  incomingClients.forEach((client) => {
    const existing = client.id
      ? byIdentity.get(client.id)
      : existingClients.find(item => identityFor(item) === identityFor(client));
    const incoming = { ...client, id: existing?.id || client.id, revision: existing?.revision || 0 };
    // Keep payment imports working without letting an older sheet restart service.
    if (isServiceHeld(existing?.status)) {
      for (const key of ["status", "lifecycle", "servicePeriods", "planMonths", "startDate",
        "endDate", "meetingDate", "meetings", "followUpDate"]) incoming[key] = existing[key];
    }
    if (existing?.meetings?.some(m => m.time) && !client.meetings) incoming.meetings = existing.meetings;
    if (existing?.payments?.some(payment => payment.cash)) {
      incoming.payments = existing.payments;
      incoming.receivedAmount = existing.receivedAmount;
    }
    const merged = normalizeClient(incoming);
    byIdentity.set(merged.id, merged);
  });

  return Array.from(byIdentity.values());
}

async function saveClients() {
  if (currentUser?.role !== "admin") {
    showToast("Admin access is required to change client records.");
    return false;
  }
  clients = clients.map(normalizeClient);
  const changed = clients.filter(
    (c) =>
      JSON.stringify(c) !==
      JSON.stringify(clientServerSnapshot.find((x) => x.id === c.id)),
  );
  const deleted = clientServerSnapshot
    .filter((c) => !clients.some((x) => x.id === c.id))
    .map((c) => ({ id: c.id, revision: c.revision || 0 }));
  try {
    const saved = await api("/api/clients", {
      method: "PUT",
      body: JSON.stringify({ clients: changed, deleted }),
    });
    clients = saved.clients.map(normalizeClient);
    clientServerSnapshot = structuredClone(clients);
    return true;
  } catch (error) {
    clients = structuredClone(clientServerSnapshot);
    render();
    showToast(`Save failed: ${error.message}`);
    setFormStatus(`Save failed: ${error.message}`);
    return false;
  }
}
function normalizeClient(client) {
  const normalized = {
    ...client,
    id: client.id || createId(),
    planMonths: Number(client.planMonths || 1),
    serviceAmount: Number(client.serviceAmount || 0),
    receivedAmount: Number(client.receivedAmount || 0),
    nutritionist: normalizeNutritionist(client.nutritionist || client.leader),
    lifecycle: lifecycleFor(client),
    paymentMode: client.paymentMode || "Unknown",
    status: client.status || "Active",
    followUpDate: client.followUpDate || "",
    createdAt: client.createdAt || new Date().toISOString(),
  };

  normalized.endDate =
    normalized.endDate ||
    (normalized.startDate ? planEndDate(normalized.startDate, normalized.planMonths) : "");
  normalized.payments = normalizePayments(normalized);
  normalized.receivedAmount = receivedFor(normalized);
  normalized.meetings = normalizeMeetings(client);
  if (!client.planMonths && normalized.meetings.length) normalized.planMonths = normalized.meetings.length;
  normalized.meetingDate =
    nextMeetingFor(normalized)?.date ||
    normalized.meetingDate ||
    normalized.startDate;
  return normalized;
}

function normalizePayments(client) {
  const entries = client.payments ?? client.collectionEntries;
  if (Array.isArray(entries)) {
    return entries.map((payment, index) => ({
      id: payment.id || `legacy-${index}`,
      date: payment.date || client.startDate,
      amount: Number(payment.amount || 0),
      mode: payment.mode || client.paymentMode || "Unknown",
      note: payment.note || "",
      ...(payment.cash && { cash: payment.cash }),
    }));
  }

  if (Number(client.receivedAmount || 0) <= 0) return [];
  return [
    {
      id: "opening",
      date: client.startDate,
      amount: Number(client.receivedAmount || 0),
      mode: client.paymentMode || "Unknown",
      note: "Opening received amount",
    },
  ];
}

// Share the slot and month-end rules used by the server, Live and the calendar.
let normalizeMeetings;
const meetingPlanReady = import("./meeting-plan.js").then(module => {
  normalizeMeetings = module.monthlyMeetings;
});

function formatCurrency(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function formatDate(value) {
  const date = new Date(`${value}T00:00:00`);
  if (!value || Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function dateDiffInDays(value) {
  const today = new Date();
  const target = new Date(`${value}T00:00:00`);
  today.setHours(0, 0, 0, 0);
  target.setHours(0, 0, 0, 0);
  return Math.round((target - today) / 86400000);
}

function addCalendarMonths(dateValue, months) {
  const date = new Date(`${dateValue}T00:00:00`);
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + Number(months || 0));
  const lastDay = new Date(
    date.getFullYear(),
    date.getMonth() + 1,
    0,
  ).getDate();
  date.setDate(Math.min(day, lastDay));
  return toDateValue(date);
}

function planEndDate(dateValue, months) {
  const date = new Date(`${addCalendarMonths(dateValue, months)}T00:00:00`);
  date.setDate(date.getDate() - 1);
  return toDateValue(date);
}

function toDateValue(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function receivedFor(client) {
  return (client.payments || []).reduce(
    (sum, payment) => sum + Math.round(Number(payment.amount || 0) * 100), 0,
  ) / 100;
}

function pendingFor(client) {
  return Math.max(Math.round(Number(client.serviceAmount || 0) * 100) - Math.round(receivedFor(client) * 100), 0) / 100;
}

function isServiceHeld(status) {
  return status === "Paused" || status === "Stopped";
}

function isPlanExpired(client) {
  return !isServiceHeld(client.status) && Boolean(client.endDate) && dateDiffInDays(client.endDate) < 0;
}

function lifecycleFor(client) {
  return client.lifecycle || (isPlanExpired(client) ? "old" : "active");
}

function inActiveList(client) {
  return !isServiceHeld(client.status) && lifecycleFor(client) === "active";
}

function inOldList(client) {
  return !isServiceHeld(client.status) && lifecycleFor(client) === "old";
}

function planLabel(months) {
  const count = Number(months || 1);
  return count === 1 ? "One time" : `${count} months`;
}

function nextMeetingFor(client) {
  if (isServiceHeld(client.status)) return;
  const pending = (client.meetings || [])
    .filter((meeting) => meeting.status === "Pending")
    .sort(
      (a, b) => new Date(`${a.date}T00:00:00`) - new Date(`${b.date}T00:00:00`),
    );
  return (
    pending.find((meeting) => dateDiffInDays(meeting.date) >= 0) ||
    pending[0]
  );
}

function renewalDaysFor(client) {
  return dateDiffInDays(client.endDate);
}

function getMeetingBadge(days) {
  if (days < 0) return `<span class="badge danger">Overdue</span>`;
  if (days === 0) return `<span class="badge danger">Today</span>`;
  if (days <= 7) return `<span class="badge warning">${days} days</span>`;
  return `<span class="badge success">Scheduled</span>`;
}

function getStatusBadge(status) {
  if (isServiceHeld(status))
    return `<span class="badge danger service-status">Service ${status.toLowerCase()}</span>`;
  const className =
    status === "Completed"
      ? "success"
      : status === "Interested"
        ? "warning"
        : "";
  return `<span class="badge ${className}">${escapeHtml(status)}</span>`;
}

function getMeetingStatusBadge(status) {
  const className =
    status === "Done" ? "success" : status === "Missed" ? "danger" : "warning";
  return `<span class="badge ${className}">${status}</span>`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function render() {
  ensureSelectedClient();
  renderToday();
  renderSyncStatus();
  renderMetrics();
  // On sign-out, clear the rendered lists with the empty client array.
  if (!currentUser || canView("overview")) renderNutritionistOverview();
  if (!currentUser || canView("reminders")) {
    renderReminders();
    renderClientBuckets();
  }
  if (!currentUser || canView("clients")) renderClients();
  if (!currentUser || canView("history") || canView("installments")) renderDetails();
  if (!currentUser || canView("payments")) renderPayments();
  for (const action of document.querySelectorAll('[data-action="profile"], [data-action="installments"]')) {
    action.hidden = !canView(action.dataset.action === "profile" ? "history" : "installments");
  }
  if (window.lucide) lucide.createIcons();
}

function selectedOverviewNutritionist() {
  return elements.overviewNutritionist?.value || "Dr Luv Patel";
}

function clientsForNutritionist(nutritionist = selectedOverviewNutritionist()) {
  return clients
    .filter(
      (client) => normalizeNutritionist(client.nutritionist) === nutritionist,
    )
    .sort((a, b) => {
      const dateOrder = nutritionistOverviewDate(a).localeCompare(
        nutritionistOverviewDate(b),
      );
      if (dateOrder !== 0) return dateOrder;
      return String(a.name).localeCompare(String(b.name));
    });
}

function meetingsThisMonthFor(client) {
  if (isServiceHeld(client.status)) return [];
  // Keep the month boundary aligned with the Meetings calendar in India.
  const month = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 7);
  return (client.meetings || []).filter(m => m.date?.slice(0, 7) === month)
    .sort((a, b) => a.date.localeCompare(b.date));
}

function nutritionistOverviewDate(client) {
  const next = nextMeetingFor(client);
  return meetingsThisMonthFor(client)[0]?.date || (next?.status === "Pending" && next.date) || "9999-12-31";
}

function hasClientPhone(client) {
  return /\d/.test(client.phone || "");
}

function contactButton(client, action, icon, label, className = "ghost-button small") {
  if (isServiceHeld(client.status) || !hasClientPhone(client)) return "";
  return `<button type="button" class="${className}" data-action="${action}" data-id="${escapeHtml(client.id)}"><i data-lucide="${icon}"></i>${label}</button>`;
}

function overviewMeetingTotal(people, total, summaryId) {
  const month = people.flatMap(meetingsThisMonthFor);
  const done = month.filter(m => m.status === "Done").length;
  const booked = month.filter(m => m.status === "Pending" && m.time).length;
  const missed = month.filter(m => m.status === "Missed").length;
  const unbooked = month.length - done - booked - missed;
  total.textContent = month.length;
  document.getElementById(summaryId).textContent = month.length ? [
    `${done} done`, booked && `${booked} booked`, unbooked && `${unbooked} to book`, missed && `${missed} missed`,
  ].filter(Boolean).join(" · ") : "";
}

function overviewMeetingProgress(client, next) {
  if (!client.meetings.length) return "";
  const done = client.meetings.filter(m => m.status === "Done").length;
  const label = `${done}/${client.meetings.length} ${client.meetings.length === 1 ? "meeting" : "meetings"} done`;
  if (!canView("meetings") || isServiceHeld(client.status)) return `<b>${label}</b>`;
  return `<button type="button" data-overview-meetings="${escapeHtml(client.id)}" data-date="${escapeHtml(next?.date || "")}"
    aria-label="${escapeHtml(client.name)} · ${label} · Open meeting calendar">${label}</button>`;
}

document.querySelector("#view-overview").addEventListener("click", event => {
  const target = event.target.closest("[data-overview-meetings]");
  if (!target || !canView("meetings")) return;
  if (target.dataset.overviewMeetings) window.openClientMeetings(target.dataset.overviewMeetings, target.dataset.date);
  else window.openClientMeetings();
});

function renderNutritionistOverview() {
  if (!elements.overviewNutritionist) return;
  const nutritionist = selectedOverviewNutritionist();
  const selectedClients = [...clientsForNutritionist(nutritionist)].sort((a,b)=>Number(inOldList(a))-Number(inOldList(b)));
  const activeClients = selectedClients.filter(inActiveList);
  const oldClients = selectedClients.filter(inOldList);
  const meetingClients = selectedClients.filter(
    (client) => meetingsThisMonthFor(client).length > 0,
  );

  elements.nutritionistTotalClients.textContent = selectedClients.length;
  elements.nutritionistActiveClients.textContent = activeClients.length;
  elements.nutritionistOldClients.textContent = oldClients.length;
  overviewMeetingTotal(selectedClients, elements.nutritionistMonthMeetings, "nutritionistMeetingSummary");
  document.getElementById("overviewMeetingsLink").hidden = !canView("meetings");
  elements.nutritionistClientTitle.textContent = `${nutritionist} Clients`;
  elements.shareNutritionistMeetingsButton.hidden = meetingClients.length === 0;

  elements.nutritionistClientList.innerHTML =
    selectedClients
      .map((client, index) => {
        const date = nutritionistOverviewDate(client);
        const dateHeading = index === 0 || date !== nutritionistOverviewDate(selectedClients[index - 1])
          ? `<h4 class="nutritionist-date-heading">${date === "9999-12-31" ? "No meeting scheduled" : escapeHtml(formatDate(date))}</h4>`
          : "";
        const monthMeetings = meetingsThisMonthFor(client);
        const candidate = nextMeetingFor(client);
        const next = candidate?.status === "Pending" ? candidate : null;
        const when = m => {
          const detail = m.status === "Missed" ? "Missed" : m.time ? m.time + " IST" : m.status === "Pending" ? "To book" : "";
          return [formatDate(m.date),detail].filter(Boolean).join(" · ");
        };
        const meetingText = monthMeetings.length
          ? monthMeetings.map(when).join(", ")
          : next ? "Next " + when(next) : "";
        const archiveStart = inOldList(client) && !inOldList(selectedClients[index-1] || client);
        return `
          ${inOldList(client) && (!index || archiveStart) ? '<details><summary>Archived clients ('+oldClients.length+')</summary>' : ''}
          ${dateHeading}
          <article class="nutritionist-client-card">
            <div>
              <strong>${escapeHtml(client.name)}</strong>
              <p>${escapeHtml(client.phone || "No phone")} · ${escapeHtml(planLabel(client.planMonths))} · Pending ${formatCurrency(pendingFor(client))}</p>
              <p class="overview-meeting-line">${inOldList(client) ? '<span class="badge">Archived</span>' : getStatusBadge(client.status)}
                ${overviewMeetingProgress(client, next)} ${escapeHtml(meetingText)}</p>
            </div>
            <div class="row-actions">
              <button class="ghost-button small" type="button" data-action="profile" data-id="${client.id}" onclick="event.stopImmediatePropagation(); handleAction(event); return false;"><i data-lucide="history"></i>History</button>
              ${contactButton(client, "nutritionist-whatsapp", "message-circle", "WhatsApp", "primary-button small")}
            </div>
          </article>
          ${inOldList(client) && index===selectedClients.length-1 ? "</details>" : ""}
        `;
      })
      .join("") ||
    `<div class="empty-state">No clients found for ${escapeHtml(nutritionist)}.</div>`;
}

function ensureSelectedClient() {
  if (!clients.some((client) => client.id === selectedClientId)) {
    selectedClientId = clients[0]?.id || "";
  }
}

function renderToday() {
  elements.todayLabel.textContent = new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date());
}

function renderSyncStatus() {
  const url = currentUser?.role === "admin" ? getSheetUrl() : "";
  elements.sheetWebAppUrl.value = url;
  elements.syncStatus.textContent = url ? "Connected" : "Not connected";
  elements.syncStatus.className = `badge ${url ? "success" : "warning"}`;
}

function setFormStatus(message) {
  if (elements.formStatus) {
    elements.formStatus.textContent = message;
  }
}

function setSaveProof(client, actionLabel) {
  if (!elements.saveProof || !client) return;
  elements.saveProof.hidden = false;
  elements.saveProof.innerHTML = `
    <strong>${escapeHtml(actionLabel)}</strong>
    <span>${escapeHtml(client.name)} · ${escapeHtml(client.phone || "No phone")} · Pending ${formatCurrency(pendingFor(client))}</span>
  `;
}

function clearSaveProof() {
  if (!elements.saveProof) return;
  elements.saveProof.hidden = true;
  elements.saveProof.innerHTML = "";
}

function filteredClients() {
  const query = elements.searchInput.value.trim().toLowerCase();
  const status = elements.statusFilter.value;
  return clients
    .filter((client) => status === "All" || client.status === status)
    .filter((client) => {
      const haystack =
        `${client.name} ${client.phone} ${client.nutritionist} ${client.status} ${client.paymentMode} ${client.followUpDate}`.toLowerCase();
      return haystack.includes(query);
    })
    .sort((a, b) => {
      if (a.id === lastSavedClientId) return -1;
      if (b.id === lastSavedClientId) return 1;
      if (inActiveList(a) !== inActiveList(b)) return inActiveList(a) ? -1 : 1;
      return (
        new Date(`${a.meetingDate}T00:00:00`) -
        new Date(`${b.meetingDate}T00:00:00`)
      );
    });
}

function renderMetrics() {
  const activeClients = clients.filter(inActiveList);
  const pendingAmount = clients.reduce(
    (sum, client) => sum + pendingFor(client),
    0,
  );
  const dueSoon = clients.filter((client) => {
    const next = nextMeetingFor(client);
    const meetingDays = next?.status === "Pending" ? dateDiffInDays(next.date) : 999;
    const renewalDays = renewalDaysFor(client);
    const followUpDays = client.followUpDate ? dateDiffInDays(client.followUpDate) : 999;
    return (client.status === "Active" && lifecycleFor(client) === "active" && (
      (meetingDays >= 0 && meetingDays <= 7) ||
      (renewalDays >= 0 && renewalDays <= 7)
    )) || (client.status === "Interested" && followUpDays >= 0 && followUpDays <= 7);
  }).length;

  elements.totalClients.textContent = activeClients.length;
  overviewMeetingTotal(activeClients, elements.monthMeetings, "monthMeetingsSummary");
  elements.pendingAmount.textContent = formatCurrency(pendingAmount);
  document.querySelector("#paymentPending").textContent = formatCurrency(pendingAmount);
  elements.dueSoonCount.textContent = dueSoon;
}

function renderClients() {
  const rows = filteredClients()
    .map((client, index) => {
      const pending = pendingFor(client);
      const next = nextMeetingFor(client);
      const days = next ? dateDiffInDays(next.date) : 0;
      const initials = client.name
        .split(" ")
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();
      return `
        <tr class="${client.id === lastSavedClientId ? "row-highlight" : ""}">
          <td data-field="Client">
            <div class="client-main">
              <div class="avatar">${escapeHtml(initials)}</div>
              <div>
                <strong>${escapeHtml(client.name)}</strong>
                <p>${escapeHtml(client.phone)}</p>
                ${client.serviceName ? `<p>${escapeHtml(client.serviceName)}</p>` : ""}
              </div>
            </div>
          </td>
          <td data-field="Nutritionist">${escapeHtml(client.nutritionist)}</td>
          <td data-field="Plan">${planLabel(client.planMonths)}<br><span class="muted">${formatDate(client.startDate)} - ${formatDate(client.endDate)}</span></td>
          <td data-field="Next meeting">${next ? `${formatDate(next.date)}${next.time ? " · " + escapeHtml(next.time) : ""}<br>${getMeetingBadge(days)}` : "—"}</td>
          <td data-field="Follow-up">${!isServiceHeld(client.status) && client.followUpDate ? `${formatDate(client.followUpDate)}<br>${getMeetingBadge(dateDiffInDays(client.followUpDate))}` : `<span class="muted">-</span>`}</td>
          <td data-field="Service">${formatCurrency(client.serviceAmount)}</td>
          <td data-field="Received">${formatCurrency(receivedFor(client))}</td>
          <td data-field="Pending"><strong>${formatCurrency(pending)}</strong></td>
          <td data-field="Mode">${escapeHtml(client.paymentMode)}</td>
          <td data-field="Status">${getStatusBadge(client.status)}</td>
          <td data-field="Actions">
            <div class="row-actions">
              <button class="action-button" type="button" data-action="profile" data-id="${escapeHtml(client.id)}" title="View history" aria-label="View history"><i data-lucide="history"></i></button>
              ${currentUser?.role === "admin" ? `
              <button class="action-button" type="button" data-action="edit" data-id="${escapeHtml(client.id)}" title="Edit client" aria-label="Edit client"><i data-lucide="pencil"></i></button>
              <button class="action-button" type="button" popovertarget="clientMenu${index}" title="More actions" aria-label="More actions"><i data-lucide="ellipsis"></i></button>
              <div class="dashboard-menu client-menu" id="clientMenu${index}" popover="auto" role="group" aria-label="Client actions">
                <strong>${escapeHtml(client.name)}</strong>
                ${contactButton(client, "remind", "message-circle", "Reminder message", "")}
                ${pending > 0 ? `<button type="button" data-action="paid" data-id="${escapeHtml(client.id)}"><i data-lucide="badge-indian-rupee"></i>Mark paid</button>` : ""}
                <button type="button" data-action="delete" data-id="${escapeHtml(client.id)}"><i data-lucide="trash-2"></i>Delete client</button>
              </div>` : ""}
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  elements.clientTable.innerHTML =
    rows ||
    `<tr><td colspan="11"><div class="empty-state">${clients.length ? "No clients match your search or filters." : currentUser?.role === "admin" ? "Select New Client to add your first client." : "No clients assigned yet."}</div></td></tr>`;
  window.lucide?.createIcons({root: elements.clientTable});
}

function renderReminders() {
  const meetingItems = clients
    .filter((client) => client.status === "Active")
    .map((client) => ({ client, meeting: nextMeetingFor(client) }))
    .filter((item) => item.meeting?.status === "Pending" && dateDiffInDays(item.meeting.date) <= 7)
    .map((item) => ({
      type: "meeting",
      ...item,
      days: dateDiffInDays(item.meeting.date),
    }));

  const renewalItems = clients
    .filter((client) => client.status === "Active")
    .map((client) => ({
      type: "renewal",
      client,
      days: renewalDaysFor(client),
    }))
    .filter((item) => item.days >= 0 && item.days <= renewalReminderWindowDays);

  const followUpItems = clients
    .filter((client) => client.status === "Interested" && client.followUpDate)
    .map((client) => ({
      type: "followup",
      client,
      days: dateDiffInDays(client.followUpDate),
    }))
    .filter((item) => item.days <= 7);

  const items = meetingItems
    .concat(renewalItems, followUpItems)
    .sort((a, b) => a.days - b.days);

  elements.reminderList.innerHTML =
    items
      .map((item) => {
        if (item.type === "renewal") {
          return `
            <article class="reminder-item">
              <div>
                <strong>${escapeHtml(item.client.name)} <span class="badge warning">Renewal ${item.days} days</span></strong>
                <p>Plan end: ${formatDate(item.client.endDate)} · Pending: ${formatCurrency(pendingFor(item.client))}</p>
              </div>
              ${contactButton(item.client, "renewal", "repeat", "Renewal")}
            </article>
          `;
        }
        if (item.type === "followup") {
          return `
            <article class="reminder-item">
              <div>
                <strong>${escapeHtml(item.client.name)} <span class="badge warning">Follow-up ${item.days < 0 ? "Overdue" : `${item.days} days`}</span></strong>
                <p>Interested client · Follow-up: ${formatDate(item.client.followUpDate)} · ${escapeHtml(item.client.phone || "No phone")}</p>
              </div>
              ${contactButton(item.client, "followup", "phone-forwarded", "Follow up")}
            </article>
          `;
        }
        return `
          <article class="reminder-item">
            <div>
              <strong>${escapeHtml(item.client.name)} ${getMeetingBadge(item.days)}</strong>
              <p>PDC meeting: ${formatDate(item.meeting.date)} · Pending: ${formatCurrency(pendingFor(item.client))}</p>
            </div>
            ${contactButton(item.client, "remind", "send", "Message")}
          </article>
        `;
      })
      .join("") ||
    `<div class="empty-state">No urgent meetings, renewals, or follow-ups. Alerts appear before meeting date, plan end date, and interested-client follow-up date.</div>`;
}

function renderClientBuckets() {
  const sortedClients = clients
    .slice()
    .sort(
      (a, b) =>
        new Date(`${a.endDate || a.startDate}T00:00:00`) -
        new Date(`${b.endDate || b.startDate}T00:00:00`),
    );
  const activeClients = sortedClients.filter(inActiveList);
  const oldClients = sortedClients.filter(inOldList);

  const renderBucketItem = (client, targetLifecycle) => {
    const days = renewalDaysFor(client);
    const expired = isPlanExpired(client);
    const badge = expired
      ? `<span class="badge danger">Expired</span>`
      : getMeetingBadge(days);
    const action = targetLifecycle === "old" ? "shift-old" : "shift-active";
    const buttonLabel =
      targetLifecycle === "old" ? "Move to Old" : "Move to Active";
    const icon = targetLifecycle === "old" ? "archive" : "rotate-ccw";

    return `
      <article class="reminder-item client-bucket-item">
        <div>
          <strong>${escapeHtml(client.name)} ${badge}</strong>
          <p>${escapeHtml(client.nutritionist)} · ${planLabel(client.planMonths)} · End: ${formatDate(client.endDate)} · Pending: ${formatCurrency(pendingFor(client))}</p>
        </div>
        <div class="bucket-actions">
          <button class="ghost-button small" type="button" data-action="profile" data-id="${client.id}" onclick="event.stopImmediatePropagation(); handleAction(event); return false;">
            <i data-lucide="history"></i>
            History
          </button>
          <button class="primary-button small" type="button" data-action="${action}" data-id="${client.id}" onclick="event.stopImmediatePropagation(); handleAction(event); return false;">
            <i data-lucide="${icon}"></i>
            ${buttonLabel}
          </button>
        </div>
      </article>
    `;
  };

  elements.clientBucketList.innerHTML = `
    <div class="client-buckets">
      <section class="client-bucket">
        <div class="bucket-heading">
          <div>
            <p class="eyebrow">Running plans</p>
            <h4>Active Clients</h4>
          </div>
          <span class="badge success">${activeClients.length}</span>
        </div>
        ${activeClients.map((client) => renderBucketItem(client, "old")).join("") || `<div class="empty-state">No active clients found.</div>`}
      </section>

      <details class="client-bucket">
        <summary>Old Clients (${oldClients.length})</summary>
        ${oldClients.map((client) => renderBucketItem(client, "active")).join("") || `<div class="empty-state">No old clients found.</div>`}
      </details>
    </div>
  `;
}

function zohoDocument(clientId, kind, paymentId = null) {
  return zohoState.documents.find(entry => entry.clientId === clientId && entry.kind === kind &&
    entry.paymentId === paymentId);
}

function zohoControl(client, kind, payment) {
  if (!canView("installments")) return "";
  const record = zohoDocument(client.id, kind, payment?.id);
  if (record && !record.pending) {
    const status = record.review ? "Review in Zoho Books" : record.status === "sent" ? "Finalized" : record.status;
    const mode = String(payment?.mode || "").trim().toLowerCase();
    const draft = kind === "invoice" && record.status === "draft" && !record.review;
    const depositPending = draft && mode === "cash" && !payment.cash?.deposit;
    const canFinalize = draft && zohoState.configured && (payment.cash?.deposit ||
      ["online", "upi", "card", "bank transfer"].includes(mode));
    return `<span>Zoho ${kind} ${escapeHtml(record.number)} · ${formatCurrency(record.amount)} · ${escapeHtml(status)}</span>
      ${depositPending ? '<small class="muted">Cash deposit pending</small>' : ""}
      ${canFinalize ? `<button type="button" class="ghost-button small" data-action="zoho-finalize-invoice"
        data-reference="${escapeHtml(record.reference)}">Finalize invoice</button>` : ""}
      ${kind === "invoice" && zohoState.configured ? `<button type="button" class="ghost-button small"
        data-action="zoho-download-invoice" data-reference="${escapeHtml(record.reference)}"
        aria-label="Download invoice ${escapeHtml(record.number)} PDF">Download PDF</button>` : ""}`;
  }
  if (!zohoState.configured) return kind === "estimate" ? '<small class="muted">Zoho Books setup pending</small>' : "";
  if (!record && kind === "estimate" && client.serviceAmount <= 0) return "";
  return `<button type="button" class="ghost-button small" data-action="zoho-document"
    data-id="${escapeHtml(client.id)}" data-kind="${kind}" data-payment-id="${escapeHtml(payment?.id || "")}">
    ${record?.pending ? "Check Zoho " + kind : "Create Zoho " + kind}
  </button>`;
}

async function finalizeZohoInvoice(button) {
  const record = zohoState.documents.find(entry => entry.reference === button.dataset.reference);
  if (!record || button.disabled ||
      !confirm(`Finalize Zoho invoice ${record.number} for ${formatCurrency(record.amount)}? This changes its status to Sent in Zoho Books without emailing the customer.`)) return;
  button.disabled = true;
  try {
    const saved = await api("/api/finance/zoho-invoice-finalize", {
      method: "POST", body: JSON.stringify({ reference: record.reference }),
    });
    Object.assign(record, saved);
    renderDetails();
    showToast(`Zoho invoice ${saved.number} finalized.`);
  } catch (error) {
    showToast(error.message);
  } finally {
    button.disabled = false;
  }
}

async function downloadZohoInvoice(button) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    const query = new URLSearchParams({ reference: button.dataset.reference });
    const response = await fetch(`/api/finance/zoho-invoice-pdf?${query}`);
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new Error(data?.error || "Unable to download the Zoho invoice.");
    }
    const filename = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1];
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url;
    link.download = filename || "Zoho-invoice.pdf";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    showToast(error.message);
  } finally {
    button.disabled = false;
  }
}

async function createZohoDocument(button) {
  const { id, kind, paymentId } = button.dataset;
  const client = clients.find(entry => entry.id === id);
  const payment = client?.payments.find(entry => entry.id === paymentId);
  if (!client || button.disabled || (kind === "invoice" && !payment)) return;
  const key = paymentId || null;
  const record = zohoDocument(id, kind, key);
  const amount = kind === "invoice" ? payment.amount : client.serviceAmount;
  if (!record?.pending && !confirm(`Create a Zoho Books ${kind} draft for ${client.name} for ${formatCurrency(amount)}?`)) return;
  button.disabled = true;
  try {
    const saved = await api("/api/finance/zoho-document", { method: "POST", body: JSON.stringify({
      clientId: id, kind, paymentId: key, amount: Math.round(amount * 100),
      revision: client.revision || 0,
    }) });
    zohoState.documents = zohoState.documents.filter(entry => entry !== record);
    zohoState.documents.push({ ...saved, clientId: id, kind, paymentId: key });
    renderDetails();
    showToast(saved.review ? `Review ${saved.number} in Zoho Books.` : `Zoho ${kind} ${saved.number} saved.`);
  } catch (err) {
    await window.crmRefresh().catch(() => {});
    showToast(err.message);
  } finally {
    button.disabled = false;
  }
}

function renderDetails() {
  renderClientSelect();
  const client = clients.find((item) => item.id === selectedClientId);
  elements.paymentForm.hidden = !client || !canView("installments");
  elements.detailClientSelect.disabled = !client;
  document.querySelector("#zohoEstimate").innerHTML = client ? zohoControl(client, "estimate") : "";
  if (!client) {
    elements.installmentTotal.textContent = formatCurrency(0);
    elements.meetingProgress.textContent = "0/0 done";
    elements.detailSummary.innerHTML = `<div class="empty-state">Add a client to see meeting and payment history.</div>`;
    elements.meetingHistory.innerHTML = "";
    elements.paymentHistory.innerHTML = "";
    return;
  }

  const doneMeetings = client.meetings.filter(
    (meeting) => meeting.status === "Done",
  ).length;
  const held = isServiceHeld(client.status);
  const next = nextMeetingFor(client);
  elements.meetingProgress.textContent = `${doneMeetings}/${client.meetings.length} done`;
  elements.installmentTotal.textContent = formatCurrency(receivedFor(client));
  elements.detailSummary.innerHTML = `
    ${currentUser?.role === "finance" ? "" : `
      <div class="summary-tile"><p>Nutritionist</p><strong>${escapeHtml(client.nutritionist)}</strong></div>
      <div class="summary-tile meeting-summary">${held ? `<p>PDC status</p>${getStatusBadge(client.status)}` : `<p>Next Meeting</p><strong>${formatDate(next?.date)}</strong>`}</div>`}
    <div class="summary-tile"><p>${held ? "Plan end" : "Plan Renewal"}</p><strong>${formatDate(client.endDate)}</strong></div>
    <div class="summary-tile"><p>Pending</p><strong>${formatCurrency(pendingFor(client))}</strong></div>
  `;

  elements.meetingHistory.innerHTML = currentUser?.role === "finance" ? "" : client.meetings
    .map((meeting, index) => {
      const days = dateDiffInDays(meeting.date);
      const detail = [
        meeting.weight ? `Weight: ${escapeHtml(meeting.weight)} kg` : "",
        meeting.goal ? `Goal: ${escapeHtml(meeting.goal)}` : "",
        meeting.notes ? `Notes: ${escapeHtml(meeting.notes)}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return `
        <article class="timeline-item">
          <div class="timeline-top">
            <div>
              <strong>Meeting ${index + 1} · ${formatDate(meeting.date)}${meeting.time ? " · " + escapeHtml(meeting.time) + " IST" : ""}</strong>
              <div class="timeline-meta">${held && meeting.status === "Pending"
                ? getStatusBadge(client.status)
                : getMeetingStatusBadge(meeting.status) + (meeting.status === "Pending" ? " " + getMeetingBadge(days) : "")}</div>
            </div>
            ${held ? "" : `<div class="timeline-actions">
              <button class="ghost-button small" type="button" data-action="meeting-done" ${meeting.status === "Done" ? "disabled" : ""} data-id="${client.id}" data-meeting-id="${meeting.id}" onclick="event.stopImmediatePropagation(); handleAction(event); return false;"><i data-lucide="check"></i>Done</button>
              <button class="ghost-button small" type="button" data-action="meeting-missed" ${meeting.status === "Missed" ? "disabled" : ""} data-id="${client.id}" data-meeting-id="${meeting.id}" onclick="event.stopImmediatePropagation(); handleAction(event); return false;"><i data-lucide="x"></i>Missed</button>
              <button class="ghost-button small" type="button" data-action="meeting-pending" ${meeting.status === "Pending" ? "disabled" : ""} data-id="${client.id}" data-meeting-id="${meeting.id}" onclick="event.stopImmediatePropagation(); handleAction(event); return false;"><i data-lucide="clock"></i>Pending</button>
              <button class="ghost-button small" type="button" data-action="meeting-note" data-id="${client.id}" data-meeting-id="${meeting.id}" onclick="event.stopImmediatePropagation(); handleAction(event); return false;"><i data-lucide="notebook-pen"></i>Note</button>
            </div>`}
          </div>
          ${detail ? `<p>${detail}</p>` : ""}
        </article>
      `;
    })
    .join("");

  elements.paymentHistory.innerHTML =
    client.payments
      .slice()
      .sort(
        (a, b) =>
          new Date(`${b.date}T00:00:00`) - new Date(`${a.date}T00:00:00`),
      )
      .map(
        (payment) => `
          <article class="timeline-item">
            <div class="timeline-top">
              <div>
                <strong>${formatCurrency(payment.amount)} · ${escapeHtml(payment.mode)}</strong>
                <p>${formatDate(payment.date)}${payment.note ? ` · ${escapeHtml(payment.note)}` : ""}</p>
              </div>
              <div class="crm-row-actions">
              ${payment.amount > 0 && !/^Adjustment \(/.test(payment.note) ? zohoControl(client, "invoice", payment) : ""}
              ${currentUser?.role === "admin" && !payment.cash && !zohoDocument(client.id, "invoice", payment.id) ? `<button class="action-button" type="button" data-action="payment-delete" data-id="${client.id}" data-payment-id="${payment.id}" title="Delete payment" aria-label="Delete payment" onclick="event.stopImmediatePropagation(); handleAction(event); return false;"><i data-lucide="trash-2"></i></button>` : ""}
              </div>
            </div>
          </article>
        `,
      )
      .join("") ||
    `<div class="empty-state">No installments recorded yet.</div>`;
}

function renderClientSelect() {
  const options = clients
    .map(
      (client) =>
        `<option value="${client.id}" ${client.id === selectedClientId ? "selected" : ""}>${escapeHtml(client.name)}</option>`,
    )
    .join("");
  elements.detailClientSelect.innerHTML = options;
}

const cashReceiptDialog = document.querySelector("#cashReceiptDialog");
const cashReceiptForm = document.querySelector("#cashReceiptForm");
let cashReceiptSelection;

function updatePaymentHolder() {
  const cash = elements.paymentEntryMode.value === "Cash";
  document.querySelector("#paymentHolderField").hidden = !cash;
  document.querySelector("#paymentHolder").required = cash;
}

function renderCollectionLedgers() {
  const entries = clients.flatMap(client => client.payments.map(payment => ({ client, payment })))
    .sort((a, b) => String(b.payment.date || "").localeCompare(String(a.payment.date || "")));
  const cash = [], online = [], other = [];
  for (const entry of entries) {
    const mode = String(entry.payment.mode).trim().toLowerCase();
    if (mode === "cash") cash.push(entry);
    else if (["online", "upi", "card", "bank transfer"].includes(mode)) online.push(entry);
    else other.push(entry);
  }
  const isReceipt = p => p.amount > 0 && (p.cash || !/^Adjustment \(/.test(p.note));
  const sum = items => items.reduce((total, { payment }) => total + Math.round(payment.amount * 100), 0) / 100;
  const deposits = cash.filter(({ payment }) => payment.cash?.deposit);
  const held = cash.filter(({ payment }) => payment.cash?.holder && !payment.cash.deposit);
  const unassigned = cash.filter(({ payment }) => isReceipt(payment) && !payment.cash?.holder);
  const adjustments = cash.filter(({ payment }) => !isReceipt(payment));
  const holders = new Map();
  for (const { payment } of held) {
    const name = payment.cash.holder;
    holders.set(name, (holders.get(name) || 0) + Math.round(payment.amount * 100));
  }

  const metric = (label, value) => `<div><span>${label}</span><strong>${formatCurrency(value)}</strong></div>`;
  const actions = (client, p) => {
    if (!isReceipt(p) || p.cash?.deposit || !canView("installments")) return "";
    const ids = `data-id="${escapeHtml(client.id)}" data-payment-id="${escapeHtml(p.id)}"`;
    return `<div class="crm-row-actions">
      <button type="button" class="ghost-button small" data-action="cash-holder" ${ids}>${p.cash?.holder ? "Update holder" : "Set holder"}</button>
      <button type="button" class="ghost-button small" data-action="cash-deposit" ${ids}>Record deposit</button>
    </div>`;
  };
  const details = (client, p) => {
    if (!isReceipt(p)) return "Balance adjustment";
    const deposit = p.cash?.deposit;
    if (deposit) return `<strong>Deposited ${formatDate(deposit.date)}</strong>
      <small>${escapeHtml(deposit.reference)} · Held by ${escapeHtml(p.cash.holder)}</small>
      <small>Logged by ${escapeHtml(deposit.recordedBy)}</small>`;
    return `<strong>${p.cash?.holder ? "With " + escapeHtml(p.cash.holder) : "Holder unknown"}</strong>${actions(client, p)}`;
  };
  const ledger = (items, type, empty) => items.length ? `<div class="collection-table"><table>
    <thead><tr><th>Client</th><th>Receipt date</th><th>Amount</th><th>${type === "cash" ? "Custody / deposit" : "Mode"}</th><th>Note</th></tr></thead>
    <tbody>${items.map(({ client, payment: p }) => `<tr>
      <td>${escapeHtml(client.name)}</td>
      <td>${p.note === "Opening received amount" ? "Unknown" : formatDate(p.date)}</td>
      <td>${formatCurrency(p.amount)}</td>
      <td>${type === "cash" ? details(client, p) : escapeHtml(p.mode)}</td>
      <td>${escapeHtml(p.note || "—")}</td>
    </tr>`).join("")}</tbody></table></div>` : `<p class="empty-state">${empty}</p>`;

  document.querySelector("#collectionLedgers").innerHTML = `
    <section class="panel collection-panel" aria-labelledby="cashLedgerTitle">
      <h3 id="cashLedgerTitle">Cash payments</h3>
      <div class="collection-metrics">${metric("Net cash recorded", sum(cash))}
        ${metric("With holders", sum(held))}${metric("Deposited", sum(deposits))}
        ${metric("Holder unknown", sum(unassigned))}
        ${adjustments.length ? metric("Balance adjustments", sum(adjustments)) : ""}
      </div>
      ${holders.size ? `<h4>Cash held by person</h4><ul class="collection-holders">${[...holders.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([name, amount]) => `<li>${escapeHtml(name)} <strong>${formatCurrency(amount / 100)}</strong></li>`).join("")}</ul>` : ""}
      ${ledger(cash, "cash", "No cash payments recorded.")}
    </section>
    <section class="panel collection-panel" aria-labelledby="onlineLedgerTitle">
      <h3 id="onlineLedgerTitle">Online payments</h3>
      <div class="collection-metrics">${metric("Net online recorded", sum(online))}</div>
      ${ledger(online, "online", "No online payments recorded.")}
    </section>
    ${other.length ? `<section class="panel collection-panel">
      <h3>Other or unknown payment modes</h3>
      <div class="collection-metrics">${metric("Net recorded", sum(other))}</div>
      ${ledger(other, "other", "")}
    </section>` : ""}
  `;
}

function openCashReceipt(action, clientId, paymentId) {
  const client = clients.find(c => c.id === clientId);
  const payment = client?.payments.find(p => p.id === paymentId);
  if (!payment) return;
  const deposit = action === "cash-deposit";
  cashReceiptSelection = { clientId, paymentId, revision: client.revision || 0, action: deposit ? "deposit" : "holder" };
  cashReceiptForm.reset();
  cashReceiptForm.elements.holder.value = payment.cash?.holder || "";
  const date = cashReceiptForm.elements.date;
  date.max = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  date.min = payment.note === "Opening received amount" ? "" : payment.date || "";
  date.value = date.max;
  date.required = deposit;
  cashReceiptForm.elements.reference.required = deposit;
  document.querySelector("#cashDepositFields").hidden = !deposit;
  document.querySelector("#cashReceiptTitle").textContent = deposit ? "Record cash deposit" : "Update cash holder";
  document.querySelector("#cashReceiptDetails").textContent = `${client.name} · ${formatCurrency(payment.amount)}`;
  document.querySelector("#cashReceiptError").textContent = "";
  cashReceiptDialog.showModal();
}

async function saveCashReceipt(event) {
  event.preventDefault();
  const button = cashReceiptForm.querySelector('[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  try {
    const saved = await api("/api/finance/cash-receipt", { method: "POST", body: JSON.stringify({
      ...cashReceiptSelection, ...Object.fromEntries(new FormData(cashReceiptForm)),
    }) });
    clients = clients.map(client => client.id === saved.id ? normalizeClient({ ...client, ...saved }) : client);
    const updated = clients.find(client => client.id === saved.id);
    clientServerSnapshot = clientServerSnapshot.map(client => client.id === saved.id ? structuredClone(updated) : client);
    cashReceiptDialog.close();
    render();
    showToast(cashReceiptSelection.action === "deposit" ? "Cash deposit recorded." : "Cash holder saved.");
  } catch (err) {
    document.querySelector("#cashReceiptError").textContent = err.message;
    if (err.message.includes("Refresh and retry")) await window.crmRefresh();
  } finally {
    button.disabled = false;
  }
}

function renderPayments() {
  renderCollectionLedgers();
  document.querySelector("#paymentPending").textContent = formatCurrency(
    clients.reduce((sum, client) => sum + pendingFor(client), 0),
  );
  const totalService = clients.reduce(
    (sum, client) => sum + Number(client.serviceAmount || 0),
    0,
  );
  const totalReceived = clients.reduce(
    (sum, client) => sum + receivedFor(client),
    0,
  );
  const percent = totalService
    ? Math.min(Math.round((totalReceived / totalService) * 100), 100)
    : 0;
  elements.paymentDonut.style.setProperty("--percent", percent);
  elements.collectionPercent.textContent = `${percent}%`;
  elements.collectionText.textContent = `${formatCurrency(totalReceived)} received of ${formatCurrency(totalService)}`;

  const pendingClients = clients
    .filter((client) => pendingFor(client) > 0)
    .sort((a, b) => pendingFor(b) - pendingFor(a));

  document.querySelector("#planValue").textContent = formatCurrency(totalService);
  document.querySelector("#receivedTotal").textContent = formatCurrency(totalReceived);
  document.querySelector("#pendingClients").textContent = pendingClients.length;
  elements.ledgerList.innerHTML =
    pendingClients
      .map(
        (client) => `
        <div class="ledger-item">
          <div>
            <strong>${escapeHtml(client.name)}</strong>
            <p>${escapeHtml(client.paymentMode)} · ${client.paymentCount ?? client.payments.length} installments</p>
          </div>
          <strong>${formatCurrency(pendingFor(client))}</strong>
          ${canView("installments") ? `<button type="button" class="ghost-button small" data-action="installments" data-id="${escapeHtml(client.id)}">Installments</button>` : ""}
        </div>
      `,
      )
      .join("") ||
    `<div class="empty-state">${clients.length ? "All PDC payments have been received." : "No PDC client payments yet."}</div>`;
}

function closeDashboardMenus() {
  document.querySelectorAll(".dashboard-menu:popover-open").forEach(menu => menu.hidePopover());
}

const clientEditor = document.querySelector("#clientEditor");
let editorDirty = false;
let editorRevision = 0;
function canLeaveEditor() {
  return !handleSubmit.saving && (!editorDirty || confirm("Discard unsaved changes to this client?"));
}

function closeClientEditor() {
  clientEditor.hidden = true;
  resetForm();
}

function showClientEditor(title) {
  switchView("view-clients");
  document.querySelector("#clientFormTitle").textContent = title;
  clientEditor.hidden = false;
  editorDirty = false;
  elements.clientName.focus({ preventScroll: true });
  clientEditor.scrollIntoView({ block: "nearest", behavior: "instant" });
}

function openNewClient() {
  if (currentUser?.role !== "admin" || !canLeaveEditor()) return;
  resetForm();
  showClientEditor("New client");
}

function updateServiceEditor() {
  const previous = clients.find(c => c.id === elements.clientId.value)?.status;
  const frozen = isServiceHeld(previous);
  const status = elements.status.value;
  const hint = document.querySelector("#serviceStatusHint");
  for (const option of elements.status.options) {
    option.disabled = (previous === "Stopped" && option.value === "Paused") ||
      (frozen && ["Interested", "Completed"].includes(option.value));
  }
  // The server extends the saved end date on resume. Edit the schedule after resuming.
  for (const field of [elements.planMonths, elements.startDate, elements.endDate])
    field.disabled = frozen;
  for (const field of [elements.meetingDate, elements.followUpDate])
    field.disabled = frozen || isServiceHeld(status);
  hint.hidden = !frozen && !isServiceHeld(status);
  if (hint.hidden) {
    hint.textContent = "";
  } else if (status === "Active") {
    hint.textContent = "Save to resume service and extend the end date by the days on hold.";
  } else if (status === previous) {
    hint.textContent = "Service " + status.toLowerCase() + ". Select Active and save to resume.";
  } else {
    hint.textContent = "Saving will " + (status === "Paused" ? "pause" : "stop") +
      " tracking and reminders and revoke private links.";
  }
}

function resetForm({ clearProof = true } = {}) {
  elements.clientForm.reset();
  elements.clientId.value = "";
  elements.phone.required = true;
  elements.planMonths.value = 3;
  elements.serviceAmount.value = 0;
  elements.receivedAmount.value = 0;
  elements.nutritionist.value = "Dr Luv Patel";
  const today = toDateValue(new Date());
  elements.startDate.value = today;
  elements.meetingDate.value = today;
  elements.followUpDate.value = "";
  elements.endDate.value = planEndDate(today, 3);
  elements.paymentDate.value = today;
  updateServiceEditor();
  editorDirty = false;
  setFormStatus("");
  if (clearProof) clearSaveProof();
}

async function handleSubmit(event) {
  event?.preventDefault();
  if (handleSubmit.saving) return;
  handleSubmit.saving = true;
  const button = document.querySelector("#saveClientButton");
  button.disabled = true;
  try {
    await saveClientForm(event);
  } finally {
    handleSubmit.saving = false;
    button.disabled = false;
  }
}

async function saveClientForm(event) {
  event?.preventDefault();
  if (!document.querySelector("#clientForm").reportValidity()) return;
  const baseClient = {
    id: elements.clientId.value || createId(),
    name: elements.clientName.value.trim(),
    serviceName: elements.clientServiceName.value.trim(),
    phone: elements.phone.value.trim(),
    planMonths: Number(elements.planMonths.value || 1),
    serviceAmount: Number(elements.serviceAmount.value || 0),
    receivedAmount: Number(elements.receivedAmount.value || 0),
    nutritionist: elements.nutritionist.value,
    paymentMode: elements.paymentMode.value,
    startDate: elements.startDate.value,
    endDate: elements.endDate.value,
    meetingDate: elements.meetingDate.value,
    followUpDate: elements.followUpDate.value,
    status: elements.status.value,
    notes: elements.notes.value.trim(),
    createdAt: new Date().toISOString(),
  };

  const existingClient = clients.find(item => item.id === baseClient.id);
  if (elements.clientId.value && (!existingClient || (existingClient.revision || 0) !== editorRevision)) {
    setFormStatus("This client changed. Reopen the record to check the latest service status.");
    return;
  }
  if (!baseClient.name || (!baseClient.phone && !existingClient)) {
    showToast("Client name and mobile number are required.");
    setFormStatus("Save blocked: client name and mobile number are required.");
    clearSaveProof();
    (baseClient.name ? elements.phone : elements.clientName).focus();
    return;
  }

  if (baseClient.receivedAmount > baseClient.serviceAmount) {
    showToast("Received amount cannot exceed the service amount.");
    setFormStatus(
      "Save blocked: received amount cannot exceed service amount.",
    );
    clearSaveProof();
    return;
  }

  const existingIndex = clients.findIndex((item) => item.id === baseClient.id);
  let savedClient;
  let successMessage = "";
  if (existingIndex >= 0) {
    const existing = clients[existingIndex];
    const diff = (Math.round(baseClient.receivedAmount * 100) - Math.round(receivedFor(existing) * 100)) / 100;
    let updatedPayments = existing.payments;

    if (diff !== 0) {
      updatedPayments = [
        ...(existing.payments || []),
        {
          id: createId(),
          date: toDateValue(new Date()),
          amount: diff,
          mode: baseClient.paymentMode,
          note: diff > 0 ? "Adjustment (Added)" : "Adjustment (Reduced)",
        },
      ];
    }

    let meetings = existing.meetings;
    if (
      baseClient.meetingDate &&
      baseClient.meetingDate !== existing.meetingDate
    ) {
      let pendingIndex = 0;
      meetings = existing.meetings.map((m) =>
        m.status === "Pending" && !m.time
          ? {
              ...m,
              date: addCalendarMonths(baseClient.meetingDate, pendingIndex++),
            }
          : m,
      );
    }
    const client = normalizeClient({
      ...existing,
      ...baseClient,
      lifecycle: isServiceHeld(existing.status) && baseClient.status === "Active" ? "active" : existing.lifecycle,
      createdAt: existing.createdAt,
      payments: updatedPayments,
      meetings,
    });
    clients[existingIndex] = client;
    savedClient = client;
    selectedClientId = client.id;
    lastSavedClientId = client.id;
    successMessage = `${client.name} updated successfully. Check Client Records below.`;
    showToast("Client record updated.");
  } else {
    const client = normalizeClient(baseClient);
    clients.push(client);
    savedClient = client;
    selectedClientId = client.id;
    lastSavedClientId = client.id;
    successMessage = `${client.name} saved successfully. Check Client Records below.`;
    showToast("New client added with monthly PDC schedule.");
  }

  if (!(await saveClients())) return;
  savedClient = clients.find(c => c.id === savedClient.id) || savedClient;
  const syncOk = await syncClientToSheet(
    savedClient,
    existingIndex >= 0 ? "client_updated" : "client_created",
  );
  render();
  clientEditor.hidden = true;
  resetForm({ clearProof: false });
  setFormStatus(
    syncOk ? `${successMessage} Google Sheet synced.` : successMessage,
  );
  setSaveProof(
    savedClient,
    existingIndex >= 0 ? "Client updated" : "Client saved",
  );
  requestAnimationFrame(() => {
    document
      .querySelector("#clients")
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function editClient(id) {
  if (currentUser?.role !== "admin" || !canLeaveEditor()) return;
  clearSaveProof();
  const client = clients.find((item) => item.id === id);
  if (!client) return;
  editorRevision = client.revision || 0;
  elements.clientId.value = client.id;
  elements.clientName.value = client.name;
  elements.clientServiceName.value = client.serviceName || "";
  elements.phone.value = client.phone;
  elements.phone.required = false;
  if (![...elements.planMonths.options].some(option => option.value === String(client.planMonths)))
    elements.planMonths.add(new Option(planLabel(client.planMonths), String(client.planMonths)));
  elements.planMonths.value = client.planMonths;
  elements.serviceAmount.value = client.serviceAmount;
  elements.receivedAmount.value = receivedFor(client);
  elements.nutritionist.value = normalizeNutritionist(
    client.nutritionist || client.leader,
  );
  elements.paymentMode.value = client.paymentMode;
  elements.startDate.value = client.startDate;
  elements.endDate.value = client.endDate;
  elements.meetingDate.value = client.meetingDate;
  elements.followUpDate.value = client.followUpDate || "";
  elements.status.value = client.status;
  updateServiceEditor();
  elements.notes.value = client.notes || "";
  setFormStatus("");
  showClientEditor("Edit client");
}

async function deleteClient(id) {
  const client = clients.find((item) => item.id === id);
  if (!client) return;
  const confirmed = confirm(`Delete ${client.name} and all monitoring history, including photos, feedback and private links? This cannot be undone.`);
  if (!confirmed) return;
  clients = clients.filter((item) => item.id !== id);
  if (!(await saveClients())) return;
  syncClientToSheet(client, "client_deleted");
  if (elements.clientId.value === id) closeClientEditor();
  render();
  showToast("Client deleted.");
}

async function markPaid(id) {
  const client = clients.find((item) => item.id === id);
  if (!client) return;
  const pending = pendingFor(client);
  if (pending <= 0) {
    showToast("This client is already fully paid.");
    setFormStatus("No payment added because the client is already fully paid.");
    return;
  }
  if (String(client.paymentMode).trim().toLowerCase() === "cash") {
    selectProfile(id, "view-installments");
    elements.paymentEntryMode.value = "Cash";
    elements.paymentAmount.value = pending;
    updatePaymentHolder();
    document.querySelector("#paymentHolder").focus();
    return;
  }
  client.payments.push({
    id: createId(),
    date: toDateValue(new Date()),
    amount: pending,
    mode: client.paymentMode,
    note: "Marked fully paid",
  });
  if (!(await saveClients())) return;
  syncClientToSheet(client, "payment_marked_full", {
    amount: pending,
    mode: client.paymentMode,
  });
  render();
  showToast(`${client.name} marked as fully paid.`);
  setFormStatus(`${client.name} marked fully paid.`);
}

async function addPayment(event) {
  event?.preventDefault();
  if (!elements.paymentForm.reportValidity()) return;
  const client = clients.find((item) => item.id === selectedClientId);
  if (!client) return;
  const amount = Number(elements.paymentAmount.value || 0);
  if (amount <= 0) {
    showToast("Installment amount must be greater than zero.");
    setFormStatus("Installment amount must be greater than zero.");
    return;
  }
  if (amount > pendingFor(client)) {
    showToast("Installment amount cannot exceed the pending balance.");
    setFormStatus("Installment cannot exceed the pending amount.");
    return;
  }
  const button = document.getElementById("addPaymentButton");
  if (button.disabled) return;
  button.disabled = true;
  const date = elements.paymentDate.value;
  const mode = elements.paymentEntryMode.value;
  try {
    const saved = await api("/api/finance/installment", { method: "POST", body: JSON.stringify({
      clientId: client.id, revision: client.revision || 0, date, mode, amount,
      holder: document.querySelector("#paymentHolder").value,
      note: elements.paymentNote.value.trim(),
    }) });
    const updated = normalizeClient({ ...client, ...saved });
    clients = clients.map(item => item.id === client.id ? updated : item);
    clientServerSnapshot = clientServerSnapshot.map(item => item.id === client.id ? structuredClone(updated) : item);
    elements.paymentForm.reset();
    elements.paymentDate.value = toDateValue(new Date());
    updatePaymentHolder();
    render();
    if (currentUser?.role === "admin") syncClientToSheet(updated, "payment_added", { amount, mode, date });
    showToast("Payment installment added successfully.");
    setFormStatus(`${formatCurrency(amount)} installment added for ${client.name}.`);
  } catch (err) {
    showToast(err.message);
  } finally {
    button.disabled = false;
  }
}


async function deletePayment(clientId, paymentId) {
  const client = clients.find((item) => item.id === clientId);
  if (!client) return;
  client.payments = client.payments.filter(
    (payment) => payment.id !== paymentId,
  );
  if (!(await saveClients())) return;
  syncClientToSheet(client, "payment_deleted", { paymentId });
  render();
  showToast("Payment installment deleted successfully.");
  setFormStatus("Payment installment deleted.");
}

async function updateMeeting(clientId, meetingId, status) {
  const client = clients.find((item) => item.id === clientId);
  const meeting = client?.meetings.find((item) => item.id === meetingId);
  if (!client || !meeting || isServiceHeld(client.status)) return;
  meeting.status = status;
  if (!(await saveClients())) return;
  syncClientToSheet(client, "meeting_updated", { meetingId, status });
  render();
  showToast(`Meeting marked as ${status.toLowerCase()}.`);
  setFormStatus(`Meeting updated to ${status.toLowerCase()}.`);
}

async function editMeetingNote(clientId, meetingId) {
  const client = clients.find((item) => item.id === clientId);
  const meeting = client?.meetings.find((item) => item.id === meetingId);
  if (!client || !meeting || isServiceHeld(client.status)) return;
  const notes = prompt("Meeting notes:", meeting.notes || "");
  if (notes === null) return;
  meeting.notes = notes;
  if (!(await saveClients())) return;
  syncClientToSheet(client, "meeting_note_saved", { meetingId });
  render();
  showToast("Meeting note saved successfully.");
  setFormStatus("Meeting note saved successfully.");
}

function reminderMessage(client) {
  const next = nextMeetingFor(client);
  const pending = pendingFor(client);
  return `Hello ${client.name}, your PDC meeting is scheduled for ${formatDate(next?.date)}. Pending payment: ${formatCurrency(pending)}. Please confirm your availability. - PDC Team`;
}

function nutritionistClientMessage(client) {
  const monthMeetings = meetingsThisMonthFor(client);
  const meetingText = monthMeetings.length
    ? monthMeetings.map((meeting) => formatDate(meeting.date)).join(", ")
    : "No meeting is scheduled for this month";
  return [
    `Hello ${client.name},`,
    "",
    "This is a professional reminder from the PDC team.",
    `Nutritionist: ${client.nutritionist}`,
    `Plan status: ${lifecycleFor(client) === "active" ? "Active" : "Old"}`,
    `This month's meeting: ${meetingText}`,
    `Pending payment: ${formatCurrency(pendingFor(client))}`,
    "",
    "Please confirm your availability for the scheduled consultation.",
    "",
    "Regards,",
    "PDC Team",
  ].join("\n");
}

function nutritionistMeetingGroupMessage(
  nutritionist = selectedOverviewNutritionist(),
) {
  const selectedClients = clientsForNutritionist(nutritionist);
  const meetingClients = selectedClients.filter(
    (client) => meetingsThisMonthFor(client).length > 0,
  );
  const monthName = new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
  }).format(new Date());
  const lines = meetingClients.map((client, index) => {
    const dates = meetingsThisMonthFor(client)
      .map((meeting) => formatDate(meeting.date))
      .join(", ");
    return `${index + 1}. ${client.name} - ${dates} - ${lifecycleFor(client) === "active" ? "Active" : "Old"} - Pending ${formatCurrency(pendingFor(client))}`;
  });
  return [
    `PDC Monthly Meeting Update - ${monthName}`,
    `Nutritionist: ${nutritionist}`,
    "",
    lines.length
      ? lines.join("\n")
      : "No client meetings are scheduled for this month.",
    "",
    "Please review the schedule and coordinate the required follow-ups.",
    "",
    "Regards,",
    "PDC Team",
  ].join("\n");
}

function renewalMessage(client) {
  return `Hello ${client.name}, your PDC plan is scheduled to end on ${formatDate(client.endDate)}. Please confirm your renewal plan to continue without interruption. Pending payment: ${formatCurrency(pendingFor(client))}. - PDC Team`;
}

function followUpMessage(client) {
  return `Hello ${client.name}, you previously expressed interest in the PDC plan. We are following up today to see whether you would like to confirm the plan details. - PDC Team`;
}

async function sendWhatsApp(client, message) {
  if (isServiceHeld(client.status)) return;
  const digits = String(client.phone || "").replace(/\D/g, "");
  if (!digits) {
    showToast("Add a mobile number to this client before opening WhatsApp.");
    return;
  }
  try {
    await navigator.clipboard.writeText(message);
    showToast("Message copied. Opening WhatsApp.");
  } catch {
    showToast("Message ready. Opening WhatsApp.");
  }
  const phone = digits.length === 10 ? `91${digits}` : digits;
  window.open(
    `https://wa.me/${phone}?text=${encodeURIComponent(message)}`,
    "_blank",
    "noopener",
  );
}

async function shareWhatsAppText(message) {
  try {
    await navigator.clipboard.writeText(message);
    showToast("Message copied. Select the WhatsApp group and send it.");
  } catch {
    showToast("Message ready. Select the WhatsApp group and send it.");
  }
  window.open(
    `https://wa.me/?text=${encodeURIComponent(message)}`,
    "_blank",
    "noopener",
  );
}

function sendReminder(id) {
  const client = clients.find((item) => item.id === id);
  if (!client) return;
  sendWhatsApp(client, reminderMessage(client));
}

function sendNutritionistWhatsApp(id) {
  const client = clients.find((item) => item.id === id);
  if (!client) return;
  sendWhatsApp(client, nutritionistClientMessage(client));
}

function shareNutritionistMeetings() {
  shareWhatsAppText(nutritionistMeetingGroupMessage());
}

function sendRenewal(id) {
  const client = clients.find((item) => item.id === id);
  if (!client) return;
  sendWhatsApp(client, renewalMessage(client));
}

function sendFollowUp(id) {
  const client = clients.find((item) => item.id === id);
  if (!client) return;
  sendWhatsApp(client, followUpMessage(client));
}

async function setClientLifecycle(id, lifecycle) {
  const client = clients.find((item) => item.id === id);
  if (!client || isServiceHeld(client.status)) return;
  client.lifecycle = lifecycle;
  client.status = lifecycle === "active" ? "Active" : "Completed";
  if (!(await saveClients())) return;
  syncClientToSheet(
    client,
    lifecycle === "active" ? "client_shifted_active" : "client_shifted_old",
    { lifecycle },
  );
  render();
  showToast(
    `${client.name} moved to ${lifecycle === "active" ? "Active Clients" : "Old Clients"}.`,
  );
}

function selectProfile(id, view = "view-history") {
  if (selectedClientId !== id) {
    elements.paymentForm.reset();
    elements.paymentDate.value = toDateValue(new Date());
  }
  selectedClientId = id;
  renderDetails();
  switchView(view);
  document
    .querySelector("#history")
    .scrollIntoView({ behavior: "smooth", block: "start" });
  if (window.lucide) lucide.createIcons();
}

function handleAction(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const { action, id, meetingId, paymentId } = button.dataset;
  button.closest(".client-menu")?.hidePopover();
  if (action === "profile") selectProfile(id);
  if (action === "installments") selectProfile(id, "view-installments");
  if (action === "edit") editClient(id);
  if (action === "delete") deleteClient(id);
  if (action === "paid") markPaid(id);
  if (action === "remind") sendReminder(id);
  if (action === "renewal") sendRenewal(id);
  if (action === "followup") sendFollowUp(id);
  if (action === "nutritionist-whatsapp") sendNutritionistWhatsApp(id);
  if (action === "shift-old") setClientLifecycle(id, "old");
  if (action === "shift-active") setClientLifecycle(id, "active");
  if (action === "meeting-done") updateMeeting(id, meetingId, "Done");
  if (action === "meeting-missed") updateMeeting(id, meetingId, "Missed");
  if (action === "meeting-pending") updateMeeting(id, meetingId, "Pending");
  if (action === "meeting-note") editMeetingNote(id, meetingId);
  if (action === "cash-holder" || action === "cash-deposit") openCashReceipt(action, id, paymentId);
  if (action === "zoho-document") createZohoDocument(button);
  if (action === "zoho-finalize-invoice") finalizeZohoInvoice(button);
  if (action === "zoho-download-invoice") downloadZohoInvoice(button);
  if (action === "payment-delete") deletePayment(id, paymentId);
}

function handleGlobalButtonClick(event) {
  const target = event.target.closest("button, a");
  if (!target) return;

  if (target.id === "saveClientButton") {
    event.preventDefault();
    event.stopPropagation();
    handleSubmit(event);
    return;
  }

  if (target.id === "addPaymentButton") {
    event.preventDefault();
    event.stopPropagation();
    addPayment(event);
    return;
  }

  if (target.dataset.action) {
    event.preventDefault();
    event.stopPropagation();
    handleAction(event);
    return;
  }
}

function getSheetUrl() {
  return localStorage.getItem(sheetUrlStorageKey) || "";
}

function saveSheetUrl() {
  const url = elements.sheetWebAppUrl.value.trim();
  if (url && !url.startsWith("https://script.google.com/")) {
    showToast(
      "The Google Apps Script Web App URL must start with https://script.google.com/.",
    );
    return;
  }
  localStorage.setItem(sheetUrlStorageKey, url);
  renderSyncStatus();
  showToast(url ? "Google Sheet URL saved." : "Google Sheet URL removed.");
  if (url) loadSheetClients({ silent: true });
}

function sheetPayload(client, eventType, extra = {}) {
  const next = nextMeetingFor(client);
  return {
    eventType,
    syncedAt: new Date().toISOString(),
    clientSnapshot: {
      ...client,
      payments: client.payments.map(({ cash, ...payment }) => payment),
      receivedAmount: receivedFor(client),
      pendingAmount: pendingFor(client),
      updatedAt: new Date().toISOString(),
    },
    client: {
      id: client.id,
      name: client.name,
      phone: client.phone,
      status: client.status,
      planMonths: client.planMonths,
      startDate: client.startDate,
      endDate: client.endDate,
      nextMeetingDate: next?.date || "",
      followUpDate: client.followUpDate || "",
      serviceAmount: client.serviceAmount,
      receivedAmount: receivedFor(client),
      pendingAmount: pendingFor(client),
      nutritionist: client.nutritionist,
      lifecycle: lifecycleFor(client),
      paymentMode: client.paymentMode,
      notes: client.notes || "",
    },
    extra,
  };
}

async function syncClientToSheet(client, eventType, extra = {}) {
  const url = getSheetUrl();
  if (!url || !client) return false;
  try {
    await fetch(url, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(sheetPayload(client, eventType, extra)),
    });
    elements.syncStatus.textContent = "Synced";
    elements.syncStatus.className = "badge success";
    return true;
  } catch {
    elements.syncStatus.textContent = "Sync failed";
    elements.syncStatus.className = "badge danger";
    showToast(
      "Google Sheet sync failed. Please verify the URL and deployment.",
    );
    return false;
  }
}

async function loadSheetClients({ silent = false } = {}) {
  const url = getSheetUrl();
  if (!url) return false;

  try {
    const exportUrl = new URL(url);
    exportUrl.searchParams.set("action", "clients");

    const response = await fetch(exportUrl.toString(), { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const payload = await response.json();
    const remoteClients = Array.isArray(payload.clients) ? payload.clients : [];
    if (remoteClients.length === 0) {
      if (!silent) showToast("No clients were found in Google Sheet.");
      return false;
    }

    clients = mergeClientLists(clients, remoteClients);
    const keepSelected = clients.some(
      (client) => client.id === selectedClientId,
    );
    selectedClientId = keepSelected ? selectedClientId : clients[0]?.id || "";
    lastSavedClientId = "";
    if (!(await saveClients())) return;
    render();
    if (!silent)
      showToast(`Loaded ${clients.length} clients from Google Sheet.`);
    return true;
  } catch {
    if (!silent) {
      elements.syncStatus.textContent = "Sync failed";
      elements.syncStatus.className = "badge danger";
      showToast(
        "Google Sheet import failed. Please verify the URL and deployment.",
      );
    }
    return false;
  }
}

async function syncAllToSheet() {
  const url = getSheetUrl();
  if (!url) {
    showToast("Please save the Google Apps Script Web App URL first.");
    return;
  }
  let failed = 0;
  for (const client of clients) {
    if (!(await syncClientToSheet(client, "manual_sync"))) failed++;
  }
  if (failed) {
    elements.syncStatus.textContent = "Sync failed";
    elements.syncStatus.className = "badge danger";
  }
  showToast(failed ? `${failed} clients could not be sent. Please retry Sync All.` : "All clients sent to Google Sheet.");
}

function exportData() {
  const blob = new Blob([JSON.stringify(clients, null, 2)], {
    type: "application/json",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `pdc-dashboard-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  showToast("Dashboard backup exported.");
}

function importData(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      const imported = JSON.parse(reader.result);
      if (!Array.isArray(imported)) throw new Error("Invalid data");
      clients = imported.map(normalizeClient);
      selectedClientId = clients[0]?.id || "";
      if (!(await saveClients())) return;
      render();
      showToast("Data imported successfully.");
    } catch {
      showToast("The import file is not a valid JSON backup.");
    }
  };
  reader.readAsText(file);
  event.target.value = "";
}

async function enableNotifications() {
  if (!("Notification" in window)) {
    showToast("Notifications are not supported in this browser.");
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    showToast("Notification permission was not granted.");
    return;
  }

  const urgentMeetings = clients.filter(
    (client) =>
      client.status === "Active" &&
      nextMeetingFor(client) &&
      nextMeetingFor(client).status === "Pending" &&
      dateDiffInDays(nextMeetingFor(client).date) <= 1,
  );
  const urgentRenewals = clients.filter(
    (client) =>
      client.status === "Active" &&
      renewalDaysFor(client) >= 0 &&
      renewalDaysFor(client) <= 1,
  );
  const urgentFollowUps = clients.filter(
    (client) =>
      client.status === "Interested" &&
      client.followUpDate &&
      dateDiffInDays(client.followUpDate) <= 1,
  );
  if (
    urgentMeetings.length === 0 &&
    urgentRenewals.length === 0 &&
    urgentFollowUps.length === 0
  ) {
    new Notification("PDC Dashboard", {
      body: "No meetings, renewals, or follow-ups due today or tomorrow.",
    });
    return;
  }
  urgentMeetings.slice(0, 3).forEach((client) => {
    const next = nextMeetingFor(client);
    new Notification(`PDC reminder: ${client.name}`, {
      body: `${formatDate(next.date)} meeting · Pending ${formatCurrency(pendingFor(client))}`,
    });
  });
  urgentRenewals.slice(0, 2).forEach((client) => {
    new Notification(`Renewal reminder: ${client.name}`, {
      body: `${formatDate(client.endDate)} plan end date`,
    });
  });
  urgentFollowUps.slice(0, 2).forEach((client) => {
    new Notification(`Follow-up reminder: ${client.name}`, {
      body: `${formatDate(client.followUpDate)} interested-client follow-up`,
    });
  });
}

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.classList.add("show");
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(
    () => elements.toast.classList.remove("show"),
    2600,
  );
}

const workspaceCards = [...document.querySelectorAll("#dashboardHome [data-workspace]")];
const sectionLinks = [...document.querySelectorAll(".nav-links [data-view]")];
const viewAliases = {
  overview: "view-overview",
  clients: "view-clients",
  history: "view-history",
  payments: "view-payments",
  reminders: "view-reminders",
};

// Mirror only the destinations enabled for the current account.
const operationsDock = document.createElement("nav");
operationsDock.id="operationsDock";
operationsDock.setAttribute("aria-label","Quick navigation");
operationsDock.hidden=true;
document.body.append(operationsDock);
function updateDock() {
  operationsDock.hidden = window.scrollY < 290 || !operationsDock.childElementCount ||
    !currentUser || !!document.querySelector("dialog[open]");
}
window.addEventListener("scroll",updateDock,{passive:true});
function renderDock(group) {
  operationsDock.replaceChildren();
  if(group==="operations"){
    const add=(text,action)=>{
      const control=document.createElement("button");
      control.type="button";
      control.textContent=text;
      control.onclick=action;
      operationsDock.append(control);
    };
    for(const [view,title] of [["monitor","Monitor"],["clients","Clients"],["meetings","Meetings"]]){
      if(canView(view)) add(title,()=>{
        switchView("view-"+view);
        window.scrollTo({top:0,behavior:"instant"});
      });
    }
    add("↑ Top",()=>window.scrollTo({top:0,behavior:"instant"}));
  }
  updateDock();
}
function switchView(viewId, { replace = false } = {}) {
  if (!currentUser) return;
  // The same list governs the chooser, sidebar, direct URLs and in-app shortcuts.
  const allowed = sectionLinks.filter(({ dataset }) => canView(dataset.view.slice(5)));
  const requested = viewAliases[viewId] || viewId;
  const activeLink = allowed.find((link) => link.dataset.view === requested);
  const view = activeLink?.dataset.view || "home";
  const group = activeLink?.dataset.group;
  renderDock(group);
  closeDashboardMenus();
  const home = document.querySelector("#dashboardHome");
  const previous = document.querySelector(".page-section.active")?.id || "home";
  const title = document.querySelector("#dashboardTitle");

  for (const card of workspaceCards) {
    const first = allowed.find((link) => link.dataset.group === card.dataset.workspace);
    card.hidden = !first;
    if (first) card.hash = first.hash;
    if (card.dataset.workspace === group) {
      title.textContent = card.textContent.trim();
    }
  }
  for (const link of sectionLinks) {
    link.hidden = link.dataset.group !== group || !allowed.includes(link);
    link.classList.toggle("active", link === activeLink);
    if (link === activeLink) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const identity = currentUser.name + " · " + roleNames[currentUser.role];
  document.querySelector("#accountName").textContent = identity;
  document.querySelector("#homeAccount").textContent = identity;
  home.hidden = !!group;
  document.querySelector(".sidebar").hidden = !group;
  document.querySelector(".app-shell").hidden = !group;
  document.querySelector("#crmStatus").hidden = !group || group !== "operations" || ["view-monitor","view-meetings"].includes(view);
  for (const control of document.querySelectorAll("#newClientButton, #exportButton, #notifyButton, .file-button"))
    control.hidden = group !== "operations" || currentUser.role !== "admin" ||
      (view === "view-monitor" && control.id === "notifyButton");

  // Share the existing client selection and payment form between both routes.
  if (view === "view-installments" || view === "view-history") {
    const panel = document.querySelector("#history");
    const destination = document.getElementById(view);
    if (panel.parentElement !== destination) destination.append(panel);
    document.querySelector("#historyTitle").textContent = view === "view-installments"
      ? "Client installments" : "Meetings, Installments & Renewal";
  }
  document.querySelectorAll(".page-section").forEach((section) =>
    section.classList.toggle("active", section.id === view),
  );
  if (location.hash !== "#" + view) {
    if (replace || (!activeLink && requested !== "home")) history.replaceState(null, "", "#" + view);
    else history.pushState(null, "", "#" + view);
  }
  if (previous !== view) {
    if (previous === "view-monitor") {
      window.closeCheckin?.();
      window.closePdcTools?.();
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    (group ? title : document.querySelector("#homeTitle")).focus({ preventScroll: true });
    window.dispatchEvent(new CustomEvent("pdc:view", { detail: view }));

  }
}

function bindEvents() {
  document.querySelector(".history-jumps").addEventListener("click",event=>{
    const id=event.target.dataset.jump;
    if(id) document.getElementById(id)?.scrollIntoView({block:"start"});
  });
  document.addEventListener("click", handleGlobalButtonClick, true);
  elements.loginForm.addEventListener("submit", handleLogin);
  document.querySelector("#loginRole").addEventListener("change", event => {
    const role = event.target.value;
    history.replaceState(null, "", role ? "#login-" + role : "#home");
    showLoginRole();
  });
  elements.passwordToggle.addEventListener("click", togglePasswordVisibility);
  elements.forgotPasswordButton.addEventListener("click", handleForgotPassword);
  document.querySelector("#homeLogout").addEventListener("click", logoutDashboard);
  document.querySelector("#logoutButton").addEventListener("click", logoutDashboard);
  document.querySelector("#importButton").addEventListener("click", () => document.querySelector("#importFile").click());
  document.querySelector("#accountMenu").addEventListener("click", event => {
    if (event.target.closest("button")) closeDashboardMenus();
  });
  [...sectionLinks, ...workspaceCards, document.querySelector(".home-link")].forEach((link) => {
    link.addEventListener("click", (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      switchView(link.hash.slice(1));
    });
  });

  elements.clientForm.addEventListener("submit", handleSubmit);
  elements.status.addEventListener("change", updateServiceEditor);
  elements.paymentForm.addEventListener("submit", addPayment);
  elements.paymentForm.addEventListener("reset", () => queueMicrotask(updatePaymentHolder));
  elements.paymentEntryMode.addEventListener("change", updatePaymentHolder);
  document.querySelector("#cashReceiptForm").addEventListener("submit", saveCashReceipt);
  document.querySelector("#cancelCashReceipt").addEventListener("click", () => cashReceiptDialog.close());
  document.querySelector("#newClientButton").addEventListener("click", openNewClient);
  document.querySelector("#resetFormButton").addEventListener("click", () => {
    if (canLeaveEditor()) {
      closeClientEditor();
      document.querySelector("#newClientButton").focus({ preventScroll: true });
    }
  });
  elements.clientForm.addEventListener("input", () => { editorDirty = true; });
  document.querySelector("#exportButton").addEventListener("click", exportData);
  document.querySelector("#importFile").addEventListener("change", importData);
  document
    .querySelector("#saveSheetUrlButton")
    .addEventListener("click", saveSheetUrl);
  document
    .querySelector("#loadSheetButton")
    .addEventListener("click", loadSheetClients);
  document
    .querySelector("#syncAllButton")
    .addEventListener("click", syncAllToSheet);
  document
    .querySelector("#notifyButton")
    .addEventListener("click", enableNotifications);
  document
    .querySelector("#printButton")
    .addEventListener("click", () => window.print());
  elements.overviewNutritionist.addEventListener(
    "change",
    renderNutritionistOverview,
  );
  elements.searchInput.addEventListener("input", renderClients);
  elements.statusFilter.addEventListener("change", renderClients);
  elements.detailClientSelect.addEventListener("change", (event) => {
    selectedClientId = event.target.value;
    elements.paymentForm.reset();
    elements.paymentDate.value = toDateValue(new Date());
    renderDetails();
    if (window.lucide) lucide.createIcons();
  });
  document.body.addEventListener("click", handleAction);
  elements.startDate.addEventListener("change", () => {
    if (!elements.startDate.value) return;
    elements.endDate.value = planEndDate(
      elements.startDate.value,
      elements.planMonths.value,
    );
    if (!elements.meetingDate.value || (!elements.clientId.value &&
        (elements.meetingDate.value < elements.startDate.value || elements.meetingDate.value > elements.endDate.value)))
      elements.meetingDate.value = elements.startDate.value;
  });
  elements.planMonths.addEventListener("change", () => {
    if (elements.startDate.value)
      elements.endDate.value = planEndDate(
        elements.startDate.value,
        elements.planMonths.value,
      );
  });

  window.addEventListener("hashchange", () => {
    if (!currentUser) return showLoginRole();
    switchView(location.hash.slice(1), { replace: true });
  });
}

Object.assign(window, {
  addPayment,
  enableNotifications,
  exportData,
  handleAction,
  handleSubmit,
  logoutDashboard,
  print: window.print.bind(window),
  resetForm,
  saveSheetUrl,
  loadSheetClients,
  shareNutritionistMeetings,
  switchView,
  syncAllToSheet,
});

bindEvents();
resetForm();
render();
