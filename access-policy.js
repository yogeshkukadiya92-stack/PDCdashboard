// The role sets the maximum scope. A named login can be limited to fewer pages.
const labels = {
  monitor: "Client Monitoring · Live",
  "monitor-pending": "Pending & reminders",
  "monitor-food": "Food photos",
  "monitor-feedback": "Coach feedback",
  "monitor-weekly": "Weekly check-ins",
  "monitor-progress": "Client progress",
  "monitor-team": "Team performance",
  "monitor-reports": "Reports & exports",
  "monitor-ai": "Ask PDC AI",
  "monitor-settings": "Monitoring settings",
  overview: "Overview", meetings: "Meetings", clients: "Clients", history: "History", reminders: "Reminders",
  operations: "Operations", team: "Team & permissions",
  crm: "CRM", "sales-reports": "Sales reports", services: "Services",
  payments: "Payments", installments: "Installments", purchases: "Purchases", commission: "Commission",
};
const coach = Object.keys(labels).filter(key => key.startsWith("monitor") && key !== "monitor-settings");
const sales = ["crm", "sales-reports", "operations"];
const roles = {
  admin: Object.keys(labels),
  coach: [...coach, "meetings"],
  salesperson: sales,
  finance: ["payments", "installments", "purchases", "commission"],
  manager: [...coach, "monitor-settings", "meetings"],
  nutritionist: [...coach, "overview", "meetings", "clients", "history", "reminders"],
  teamleader: [...coach, ...sales],
};
// Scheduling and linking a calendar are opt-in for non-admins, including legacy logins.
const defaults = Object.fromEntries(Object.entries(roles).map(([role,keys]) =>
  [role, keys.filter(key => role === "admin" || key !== "meetings")]));
export const pageCatalog = { labels, roles, defaults };

export function validatePages(role, pages) {
  if (typeof role !== "string" || !Object.hasOwn(roles, role)) throw new Error("Choose a valid role.");
  const allowed = roles[role];
  if (pages === undefined) return [...defaults[role]];
  if (!Array.isArray(pages) || !pages.length) throw new Error("Select at least one page.");
  if (pages.length > allowed.length || pages.some(page => !allowed.includes(page)) ||
      new Set(pages).size !== pages.length) throw new Error("Choose only pages available for this role.");
  if (role === "admin" && pages.length !== allowed.length) throw new Error("Admins have full access.");
  if (!pages.includes("monitor") && (["coach","manager"].includes(role) || pages.some(page => page.startsWith("monitor-"))))
    throw new Error("Enable Client Monitoring to choose its pages.");
  return allowed.filter(page => pages.includes(page));
}

export function effectivePages(user) {
  if (!user || !Object.hasOwn(roles, user.role)) return [];
  // NULL is the legacy/default policy. A malformed saved policy grants no pages.
  if (user.role === "admin" || user.pages == null) return defaults[user.role];
  try {
    const saved = typeof user.pages === "string" ? JSON.parse(user.pages) : user.pages;
    if (!Array.isArray(saved)) return [];
    return roles[user.role].filter(key => saved.includes(key) &&
      (!key.startsWith("monitor-") || saved.includes("monitor")));
  } catch {
    return [];
  }
}

export const can = (user, page) => effectivePages(user).includes(page);
