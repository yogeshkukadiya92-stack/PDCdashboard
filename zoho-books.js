import { createHash } from "node:crypto";
import { istDay, phoneKey } from "./crm-domain.js";

const regions = { in: "in", us: "com", eu: "eu", au: "com.au", jp: "jp", ca: "ca", sa: "sa" };
const normalizeName = name => String(name || "").trim().replace(/\s+/g, " ").toLowerCase();
const paise = value => Math.round(Number(value) * 100);
const isId = value => /^\d+$/.test(String(value || ""));

export function createZohoBooks({ db, fail, getClient, getReceipts, audit, env = process.env, request = fetch }) {
  const domain = regions[env.ZOHO_REGION || "in"];
  const org = env.ZOHO_ORGANIZATION_ID;
  const defaultItem = env.ZOHO_SERVICE_ITEM_ID;
  let itemsByNutritionist = {};
  try {
    itemsByNutritionist = Object.fromEntries(Object.entries(JSON.parse(env.ZOHO_SERVICE_ITEMS || "{}"))
      .filter(([name, id]) => normalizeName(name) && isId(id))
      .map(([name, id]) => [normalizeName(name), String(id)]));
  } catch {
    // Invalid mapping leaves organization setup incomplete unless a default item is configured.
  }
  const configured = Boolean(domain && isId(org) &&
    (isId(defaultItem) || Object.keys(itemsByNutritionist).length) && env.ZOHO_CLIENT_ID &&
    env.ZOHO_CLIENT_SECRET && env.ZOHO_REFRESH_TOKEN);

  db.exec(`CREATE TABLE IF NOT EXISTS zoho_documents (
    reference TEXT PRIMARY KEY, client_id TEXT NOT NULL, payment_id TEXT,
    kind TEXT NOT NULL, amount INTEGER NOT NULL, document TEXT
  )`);
  const find = db.prepare("SELECT document, amount, client_id, payment_id, kind FROM zoho_documents WHERE reference=?");
  const referenceFor = (clientId, kind, paymentId) => "PDC-" +
    createHash("sha256").update(JSON.stringify([org, clientId, kind, paymentId])).digest("hex").slice(0, 28);
  const reserve = db.prepare(`INSERT OR IGNORE INTO zoho_documents
    (reference, client_id, payment_id, kind, amount) VALUES (?, ?, ?, ?, ?)`);
  const finish = db.prepare("UPDATE zoho_documents SET document=? WHERE reference=?");
  const forget = db.prepare("DELETE FROM zoho_documents WHERE reference=? AND document IS NULL");
  const activeClients = new Set();
  let token, tokenExpires, refreshing;

  async function accessToken() {
    if (token && Date.now() < tokenExpires) return token;
    refreshing ||= (async () => {
      const response = await request(`https://accounts.zoho.${domain}/oauth/v2/token`, {
        method: "POST", signal: AbortSignal.timeout(12000),
        body: new URLSearchParams({
          grant_type: "refresh_token", refresh_token: env.ZOHO_REFRESH_TOKEN,
          client_id: env.ZOHO_CLIENT_ID, client_secret: env.ZOHO_CLIENT_SECRET,
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.access_token) fail("Zoho rejected the connection. Check the OAuth settings.", 502);
      token = data.access_token;
      tokenExpires = Date.now() + Math.max(0, Number(data.expires_in || 3600) - 60) * 1000;
      return token;
    })();
    try {
      return await refreshing;
    } catch {
      fail("Unable to authorize Zoho Books. Check the region and OAuth settings.", 502);
    } finally {
      refreshing = null;
    }
  }

  async function booksRequest(path, query, body, accept = "application/json") {
    const url = new URL(`https://www.zohoapis.${domain}/books/v3/${path}`);
    url.search = new URLSearchParams({ organization_id: org, ...query });
    const authorization = await accessToken();
    let response;
    try {
      response = await request(url, {
        method: body ? "POST" : "GET", signal: AbortSignal.timeout(15000),
        headers: { Authorization: `Zoho-oauthtoken ${authorization}`, "Content-Type": "application/json", Accept: accept },
        ...(body && { body: JSON.stringify(body) }),
      });
    } catch {
      fail("Zoho Books did not respond. Check the document status before retrying.", 502);
    }
    if (response.status === 401) token = null;
    return response;
  }

  async function books(path, query = {}, body) {
    const response = await booksRequest(path, query, body);
    const data = await response.json().catch(() => null);
    if (response.ok && data?.code === 0) return data;
    const rejected = response.status >= 400 && response.status < 500 && response.status !== 408;
    const error = new Error(rejected
      ? "Zoho Books rejected the request. Check the organization, customer, item and tax settings in Zoho."
      : "Zoho Books did not confirm the result. Check the document status before retrying.");
    error.status = 502;
    error.zohoRejected = rejected;
    throw error;
  }

  async function customerFor(client) {
    const name = String(client.name).trim();
    const phone = phoneKey(client.phone);
    const results = await books("contacts", { contact_name: name, contact_type: "customer" });
    const candidates = (results.contacts || []).filter(c => normalizeName(c.contact_name) === normalizeName(name));
    const matches = candidates.filter(c => phone && [c.phone, c.mobile].some(number => phoneKey(number) === phone));
    const [candidate] = matches.length ? matches : candidates;
    if (results.page_context?.has_more_page || matches.length > 1 || (!matches.length && candidates.length > 1) ||
        (!matches.length && phone && candidate && (candidate.phone || candidate.mobile))) {
      fail("Resolve the matching customer and phone number in Zoho Books before continuing.", 409);
    }
    const customer = candidate || (await books("contacts", {}, {
      contact_name: name, contact_type: "customer",
      ...(phone && { contact_persons: [{ first_name: name, phone: client.phone, is_primary_contact: true }] }),
    })).contact;
    if (!isId(customer?.contact_id) || customer.currency_code !== "INR" || customer.status === "inactive")
      fail("The Zoho customer must be active and use INR. Check the customer settings in Zoho Books.", 409);
    return String(customer.contact_id);
  }

  function list() {
    return db.prepare("SELECT client_id, payment_id, kind, reference, document FROM zoho_documents")
      .all().map(row => ({
        clientId: row.client_id, paymentId: row.payment_id, kind: row.kind, reference: row.reference,
        ...(row.document ? JSON.parse(row.document) : { pending: true }),
      }));
  }

  async function create(user, input) {
    if (!configured) fail("Zoho Books setup is pending. Ask your PDC administrator to connect the organization.", 503);
    const { clientId, paymentId, kind } = input;
    if (!["invoice", "estimate"].includes(kind)) fail("Choose invoice or estimate.");
    const client = getClient(String(clientId));
    if (!client) fail("Client not found.", 404);
    const payment = kind === "invoice" && getReceipts(client).find(entry => entry.id === paymentId);
    const key = kind === "invoice" ? paymentId : null;
    const reference = referenceFor(client.id, kind, key);
    const saved = find.get(reference);
    if (saved?.document) return JSON.parse(saved.document);
    const item = Object.hasOwn(itemsByNutritionist, normalizeName(client.nutritionist))
      ? itemsByNutritionist[normalizeName(client.nutritionist)]
      : defaultItem;
    if (!saved && !isId(item)) fail("Choose a nutritionist with a configured Zoho Books service item.", 409);
    const service = paise(client.serviceAmount);
    const received = paise(client.receivedAmount);
    const amount = kind === "invoice" ? paise(payment?.amount) : service;
    if (!saved && ((client.revision || 0) !== input.revision || amount !== input.amount))
      fail("The PDC entry changed. Refresh and review the amount before continuing.", 409);
    if (!saved && (!Number.isSafeInteger(amount) || amount <= 0 || /^Adjustment \(/.test(payment?.note || "")))
      fail("Select a positive service amount or a received payment.");
    if (activeClients.has(client.id)) fail("A Zoho document is already being checked for this client.", 409);
    activeClients.add(client.id);
    const resource = kind === "invoice" ? "invoices" : "estimates";

    function remember(document, expected) {
      const id = document?.[`${kind}_id`];
      if (!isId(id) || document.reference_number !== reference || !Number.isFinite(Number(document.total)))
        fail(`Zoho did not return the document details. Check reference ${reference} in Zoho Books.`, 502);
      const result = {
        id: String(id), number: String(document[`${kind}_number`] || id),
        status: String(document.status || ""), amount: Number(document.total), reference,
        review: paise(document.total) !== expected || document.currency_code !== "INR" || document.status !== "draft",
      };
      finish.run(JSON.stringify(result), reference);
      audit(user, `zoho_${kind}_saved`, client.id);
      return result;
    }

    try {
      const existing = await books(resource, { reference_number: reference });
      const matches = (existing[resource] || []).filter(entry => entry.reference_number === reference);
      if (matches.length > 1) fail(`Multiple records match ${reference}. Review them in Zoho Books.`, 409);
      if (matches.length === 1) {
        if (!saved) reserve.run(reference, client.id, key, kind, amount);
        return remember(matches[0], saved?.amount ?? amount);
      }
      if (saved) fail(`Creation is unconfirmed. Check reference ${reference} in Zoho Books.`, 409);

      const customer = await customerFor(client);
      const latest = getClient(client.id);
      if (!latest || (latest.revision || 0) !== input.revision)
        fail("The PDC entry changed. Refresh and review the amount before continuing.", 409);
      if (!reserve.run(reference, client.id, key, kind, amount).changes)
        fail("This Zoho document is already being processed.", 409);
      const description = kind === "estimate" ? "PDC service estimate" : [
        "PDC service payment",
        `Service amount: INR ${(service / 100).toFixed(2)}`,
        `Received on this entry: INR ${(amount / 100).toFixed(2)}`,
        `Total received: INR ${(received / 100).toFixed(2)}`,
        `Remaining service balance: INR ${(Math.max(service - received, 0) / 100).toFixed(2)}`,
      ].join("\n");
      let result;
      try {
        result = await books(resource, kind === "invoice" ? { send: "false" } : {}, {
          customer_id: customer, reference_number: reference, date: istDay(new Date()),
          is_inclusive_tax: true, line_items: [{ item_id: item, quantity: 1, rate: amount / 100, description }],
        });
      } catch (error) {
        if (error.zohoRejected) forget.run(reference);
        throw error;
      }
      return remember(result[kind], amount);
    } finally {
      activeClients.delete(client.id);
    }
  }

  function linkedInvoice(reference) {
    const saved = find.get(String(reference || ""));
    if (!saved?.document || saved.kind !== "invoice" ||
        reference !== referenceFor(saved.client_id, saved.kind, saved.payment_id))
      fail("Linked Zoho invoice not found.", 404);
    if (!configured) fail("Connect Zoho Books to use this invoice.", 503);
    const invoice = JSON.parse(saved.document);
    if (!isId(invoice.id)) fail("Linked Zoho invoice not found.", 404);
    return { saved, invoice };
  }

  async function finalizeInvoice(user, reference) {
    const { saved, invoice } = linkedInvoice(reference);
    const client = getClient(saved.client_id);
    const payment = client && getReceipts(client).find(entry => entry.id === saved.payment_id);
    const mode = normalizeName(payment?.mode);
    const eligible = mode === "cash" ? Boolean(payment.cash?.deposit)
      : ["online", "upi", "card", "bank transfer"].includes(mode);
    if (!eligible || paise(payment?.amount) !== saved.amount)
      fail("Finalize an invoice only after an online payment or a recorded cash deposit.", 409);
    if (activeClients.has(client.id)) fail("A Zoho document is already being checked for this client.", 409);

    activeClients.add(client.id);
    try {
      const path = `invoices/${invoice.id}`;
      let current = (await books(path)).invoice;
      if (current?.reference_number !== reference || current.currency_code !== "INR" ||
          paise(current.total) !== saved.amount) fail("Review the invoice reference, amount and currency in Zoho Books.", 409);
      if (current.status === "draft") {
        await books(`${path}/status/sent`, {}, {});
        current = (await books(path)).invoice;
      }
      if (!["sent", "unpaid", "overdue", "partially_paid", "paid"].includes(current?.status) ||
          current.reference_number !== reference || current.currency_code !== "INR" ||
          paise(current.total) !== saved.amount)
        fail("Zoho Books did not confirm the invoice status. Review it before retrying.", 409);

      const result = { ...invoice, number: String(current.invoice_number || invoice.number),
        status: current.status, review: false };
      finish.run(JSON.stringify(result), reference);
      if (invoice.status === "draft") audit(user, "zoho_invoice_finalized", client.id);
      return result;
    } finally {
      activeClients.delete(client.id);
    }
  }

  async function invoicePdf(reference) {
    const { invoice } = linkedInvoice(reference);
    const response = await booksRequest("invoices/pdf", { invoice_ids: invoice.id }, undefined, "application/pdf");
    if (!response.ok) fail("Zoho Books could not provide the invoice PDF. Check the invoice in Zoho Books.", 502);
    const bytes = await response.arrayBuffer().catch(() => null);
    const pdf = bytes ? Buffer.from(bytes) : null;
    if (pdf?.subarray(0, 5).toString("ascii") !== "%PDF-")
      fail("Zoho Books did not return an invoice PDF.", 502);
    const number = String(invoice.number || invoice.id).replace(/[^a-zA-Z0-9_.-]/g, "-").slice(0, 100);
    return { pdf, filename: `Zoho-invoice-${number}.pdf` };
  }

  function protectReceipts(client, incoming) {
    const linked = db.prepare("SELECT payment_id FROM zoho_documents WHERE client_id=?").all(client.id);
    if (!linked.length) return;
    if (!incoming) fail("Keep clients with a linked Zoho document.", 409);
    const before = getReceipts(client);
    const after = getReceipts(incoming);
    for (const { payment_id: id } of linked) {
      if (!id) continue;
      const old = before.find(payment => payment.id === id);
      const next = after.find(payment => payment.id === id);
      if (!next || paise(next.amount) !== paise(old?.amount) || normalizeName(next.mode) !== normalizeName(old?.mode))
        fail("Keep the amount and payment mode linked to the Zoho invoice.", 409);
    }
  }

  return { configured, list, create, protectReceipts, invoicePdf, finalizeInvoice };
}
