import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createZohoBooks } from "../zoho-books.js";

test("Zoho documents use the receipt and plan amounts and recover an uncertain save without duplication", async () => {
  const client = { id: "pdc-1", name: "Test Customer", phone: "9876543210",
    serviceAmount: 35000, receivedAmount: 20000, revision: 3, nutritionist: "Dr Luv Patel" };
  const receipts = [{ id: "receipt-1", amount: 20000, mode: "Cash" }];
  const saved = new Map();
  const posts = [];
  let pdfRequests = 0;
  let validPdf = true;
  let finalizations = 0;
  const db = new DatabaseSync(":memory:");
  const zoho = createZohoBooks({
    db, audit: () => {}, getClient: () => client, getReceipts: () => receipts,
    fail(message, status) { throw Object.assign(new Error(message), { status }); },
    env: { ZOHO_ORGANIZATION_ID: "123", ZOHO_SERVICE_ITEMS: JSON.stringify({ "Dr Luv Patel": "456", "Dt Nilesh Lakhani": "457" }),
      ZOHO_CLIENT_ID: "client", ZOHO_CLIENT_SECRET: "secret", ZOHO_REFRESH_TOKEN: "refresh" },
    async request(input, options) {
      const url = new URL(input);
      if (url.hostname === "accounts.zoho.in") return Response.json({ access_token: "token", expires_in: 3600 });
      assert.equal(url.hostname, "www.zohoapis.in");
      assert.equal(url.searchParams.get("organization_id"), "123");
      assert.equal(options.headers.Authorization, "Zoho-oauthtoken token");
      if (url.pathname === "/books/v3/invoices/pdf") {
        pdfRequests++;
        assert.equal(url.searchParams.get("invoice_ids"), "100");
        assert.equal(options.headers.Accept, "application/pdf");
        return new Response(validPdf ? "%PDF-1.7 test invoice" : "Unexpected invoice data");
      }
      if (url.pathname === "/books/v3/invoices/100") {
        return Response.json({ code: 0, invoice: [...saved.values()].find(entry => entry.invoice_id) });
      }
      if (url.pathname === "/books/v3/invoices/100/status/sent") {
        assert.equal(options.method, "POST");
        finalizations++;
        [...saved.values()].find(entry => entry.invoice_id).status = "sent";
        return Response.json({ code: 0 });
      }
      const resource = url.pathname.split("/").at(-1);
      if (resource === "contacts") return Response.json({ code: 0, contacts: [{
        contact_name: client.name, contact_id: "789", phone: "+91 9876543210", currency_code: "INR",
      }] });
      if (options.method === "GET") return Response.json({ code: 0,
        [resource]: [saved.get(url.searchParams.get("reference_number"))].filter(Boolean),
      });
      const data = JSON.parse(options.body);
      posts.push(data);
      const kind = resource === "invoices" ? "invoice" : "estimate";
      const document = { [`${kind}_id`]: "100", [`${kind}_number`]: "DOC-01",
        reference_number: data.reference_number, currency_code: "INR", status: "draft", total: data.line_items[0].rate };
      saved.set(data.reference_number, document);
      if (kind === "invoice") {
        assert.equal(url.searchParams.get("send"), "false");
        throw new Error("response lost after save");
      }
      return Response.json({ code: 0, estimate: document });
    },
  });
  const invoice = { clientId: client.id, paymentId: "receipt-1", kind: "invoice", revision: 3, amount: 2000000 };
  await assert.rejects(zoho.create({}, { ...invoice, amount: 3500000 }), { status: 409 });
  await assert.rejects(zoho.create({}, invoice), { status: 502 });
  assert.equal(zoho.list()[0].pending, true);
  const recovered = await zoho.create({}, invoice);
  assert.equal(recovered.amount, 20000);
  await assert.rejects(zoho.finalizeInvoice({}, recovered.reference), { status: 409 });
  assert.equal(finalizations, 0);
  receipts[0].cash = { deposit: { id: "deposit-1" } };
  assert.equal((await zoho.finalizeInvoice({}, recovered.reference)).status, "sent");
  assert.equal((await zoho.finalizeInvoice({}, recovered.reference)).status, "sent");
  assert.equal(finalizations, 1);

  assert.equal((await zoho.create({}, invoice)).status, "sent");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].line_items[0].item_id, "456");
  assert.match(posts[0].line_items[0].description, /Remaining service balance: INR 15000.00/);
  assert.throws(() => zoho.protectReceipts(client, null), { status: 409 });

  client.nutritionist = "Dt Nilesh Lakhani";
  const estimate = await zoho.create({}, { clientId: client.id, kind: "estimate", revision: 3, amount: 3500000 });
  assert.equal(estimate.amount, 35000);
  assert.equal(estimate.status, "draft");
  assert.equal(posts.length, 2);
  assert.equal(posts[1].line_items[0].item_id, "457");
  await assert.rejects(zoho.invoicePdf(estimate.reference), { status: 404 });
  await assert.rejects(zoho.invoicePdf("100"), { status: 404 });
  assert.equal(pdfRequests, 0);
  const file = await zoho.invoicePdf(recovered.reference);
  assert.equal(file.filename, "Zoho-invoice-DOC-01.pdf");
  assert.equal(file.pdf.toString(), "%PDF-1.7 test invoice");
  validPdf = false;
  await assert.rejects(zoho.invoicePdf(recovered.reference), { status: 502 });
  db.close();
});
