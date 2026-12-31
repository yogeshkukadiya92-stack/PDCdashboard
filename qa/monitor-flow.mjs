import { chromium } from "playwright";
import assert from "node:assert/strict";
import { expectHome, openWorkspace } from "./workspaces.mjs";

const base = process.env.QA_BASE_URL;
if (!base || !/^http:\/\/127\.0\.0\.1:\d+$/.test(base) || new URL(base).port === "3000")
  throw new Error("Run through qa/run.mjs with its isolated test data directory.");

const browser = await chromium.launch({
  headless: true,
  channel: process.env.PDC_BROWSER_CHANNEL || undefined,
});
const errors = [];
const capture = (page) => page.on("pageerror", (error) => errors.push(error.message));
const submit = async (page, form, expected) => {
  await page.locator(form + " button[type=submit]").click();
  await page.waitForFunction((message) => {
    const status = document.querySelector("#ciStatus");
    return status?.textContent === message || status?.classList.contains("ci-error");
  }, expected);
  assert.equal(await page.locator("#ciStatus").textContent(), expected);
};
const fitsPhone = async (page) => {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
};

try {
  const staff = await browser.newPage({ viewport: { width: 1680, height: 1100 } });
  capture(staff);

  // Use a large browser rendering of the existing food asset as a camera-size PNG.
  const image = await staff.goto(base + "/assets/login-food.webp");
  assert.equal(image.status(), 200);
  const asset = staff.locator("img");
  await asset.evaluate((img) => {
    img.style.cssText = "width:1600px;height:900px;max-width:none;object-fit:cover";
  });
  const mealImage = await asset.screenshot({ type: "png" });
  assert.equal(mealImage.readUInt32BE(16), 1600);

  await staff.goto(base);
  await staff.locator("#loginEmail").fill("qa-admin@example.com");
  await staff.locator("#loginPassword").fill("QaTest12345");
  await staff.locator("#loginForm button[type=submit]").click();
  await expectHome(staff);
  const addClient = (id, name, phone) => staff.evaluate(async (identity) => {
    const { today } = await api("/api/monitor");
    const client = normalizeClient({
      ...identity,
      lifecycle: "active", status: "Active", planMonths: 2, startDate: today,
      endDate: planEndDate(today, 2), meetingDate: today,
      nutritionist: "Dr Luv Patel", serviceAmount: 4000, receivedAmount: 0,
    });
    await api("/api/clients", {
      method: "PUT", body: JSON.stringify({ clients: [client], deleted: [] }),
    });
  }, { id, name, phone });
  await addClient("qa-monitor", "Monitoring QA", "9990001122");
  await openWorkspace(staff, "operations");
  await staff.locator("#monSearch").fill("Monitoring QA");
  const row = staff.locator(".mon-matrix tr").filter({ hasText: "Monitoring QA" });
  const startWeight = row.locator(".mon-start-weight");
  const currentWeight = row.locator(".mon-current-weight");
  const liveReview = row.locator(".mon-star-review");
  const metric = (key) => staff.locator("#monSummary [data-mon-filter=" + key + "]");
  const checkSummary = async (expected) => {
    for (const [key, value] of Object.entries(expected)) {
      const displayed = await metric(key).locator("strong").innerText();
      assert.equal(displayed.replace(/\s/g, ""), value, "Live summary for " + key);
    }
  };
  await checkSummary({ active: "1" });
  const headings = await staff.locator(".mon-matrix th").allTextContents();
  assert.deepEqual(headings.slice(headings.indexOf("Starting weight"), headings.indexOf("Star review") + 1),
    ["Starting weight", "Current weight", "Form", "Star review"]);
  await row.locator("[data-mon-edit=profile]").click();
  assert.equal(await staff.locator("#ciName").innerText(), "Monitoring QA");
  assert.equal(await staff.locator("[data-ci-action=issue-link]").count(), 0);
  await staff.locator("#ciProfile [name=startWeight]").fill("75");
  await staff.locator("#ciProfile [name=targetWeight]").fill("72");
  await staff.locator("#ciProfile [name=goal]").fill("Record meals regularly");
  await staff.locator("#ciProfile [name=coachId]").selectOption({ index: 1 });
  await submit(staff, "#ciProfile", "Coaching profile saved.");
  await staff.locator("#ciConsent [name=consent]").check();
  await submit(staff, "#ciConsent", "Consent saved.");
  await staff.locator("[data-ci-action=issue-link]").click();
  const link = await staff.locator("#ciLink").inputValue();
  assert.ok(link.startsWith(base + "/checkin.html#"));
  await staff.locator("[data-ci-action=close]").click();
  // A staff weigh-in from Live should leave the starting value and the form untouched.
  assert.match(await startWeight.innerText(), /75\s*kg/);
  await currentWeight.click();
  assert.match(await staff.locator("#ciWeight .ci-start-weight").innerText(), /75\s*kg/);
  assert.equal(await staff.locator("#ciWeekly").count(),0);
  const liveWeightInput = staff.locator("#ciWeight [name=weight]");
  assert.equal(await liveWeightInput.inputValue(), "");
  await liveWeightInput.fill("74.9");
  await submit(staff, "#ciWeight", "Weight saved.");
  await staff.locator("[data-ci-action=close]").click();
  assert.match(await startWeight.innerText(), /75\s*kg/);
  assert.match(await currentWeight.innerText(), /74\.9\s*kg/);
  assert.doesNotMatch((await liveReview.allInnerTexts()).join(" "), /★|[1-5]\s*\/\s*5/);
  await checkSummary({ weightDone: "1/1", formDone: "0/1" });

  const client = await browser.newPage({ viewport: { width: 390, height: 844 } });
  capture(client);
  const loaded = client.waitForResponse(base + "/api/monitor");
  await client.goto(link);
  const snapshot = await (await loaded).json();
  assert.equal(snapshot.role, "client");
  assert.deepEqual(snapshot.clients.map((item) => item.id), ["qa-monitor"]);
  assert.equal(snapshot.clients[0].phone, "");
  assert.deepEqual(snapshot.users, []);
  await client.locator("#checkinPortal #ciMeal").waitFor();
  assert.ok(client.url() === base + "/checkin.html");
  assert.equal(await client.locator("#ciName").innerText(), "Monitoring QA");
  assert.equal(await client.locator("[data-ci-tab=profile],[data-ci-tab=feedback]").count(), 0);
  await fitsPhone(client);
  await client.locator("[data-ci-slot=morning]").click();
  await client.locator("#ciMeal [name=photo]").setInputFiles({
    name: "breakfast.png", mimeType: "image/png", buffer: mealImage,
  });
  await client.locator("#ciMeal [name=note]").fill("Morning test meal");
  const fetchedPhoto = client.waitForResponse("**/api/monitor/photo/*");
  await submit(client, "#ciMeal", "Morning meal recorded.");
  const photo = await fetchedPhoto;
  assert.equal(photo.headers()["content-type"], "image/jpeg");
  assert.ok((await photo.body()).length <= 200_000);
  const width = await client.locator(".ci-photo img").evaluate(async (img) => {
    await img.decode();
    return img.naturalWidth;
  });
  assert.ok(width > 0 && width <= 1280);
  await client.locator(".ci-photo").click();
  await client.getByRole("button", { name: "Close photo" }).click();
  await fitsPhone(client);

  await client.locator("[data-ci-tab=weekly]").click();
  await client.locator("#ciWeekly [name=diet]").fill("90");
  await client.locator("#ciWeight [name=weight]").fill("74.8");
  await submit(client, "#ciWeight", "Weight saved.");
  assert.equal(await client.locator("#ciWeekly [name=diet]").inputValue(), "90");
  await client.locator("#ciWeekly [name=water]").fill("2.5");
  await client.locator("#ciWeekly [name=exercise]").fill("30");
  for (const key of ["energy", "sleep", "support"])
    await client.locator("#ciWeekly [name=" + key + "]").selectOption("4");
  await client.locator("#ciWeekly [name=comments]").fill("QA weekly feedback");
  const satisfaction = client.locator("#ciWeekly [name=satisfaction]");
  assert.equal(await satisfaction.evaluate(control => control.validity.valueMissing), true);
  await satisfaction.selectOption("5");
  await client.locator("#ciWeight [name=weight]").fill("74.5");
  await submit(client, "#ciWeekly", "Weight and weekly feedback saved.");
  assert.equal(await satisfaction.inputValue(), "5");
  assert.equal(await client.locator("#ciWeight[data-edited]").count(), 0);
  await fitsPhone(client);
  await client.locator("[data-ci-tab=progress]").click();
  await client.getByText("Record meals regularly", { exact: true }).waitFor();
  await client.getByText("QA weekly feedback", { exact: true }).waitFor();
  await client.getByText("Overall satisfaction 5/5 · Coach support 4/5", { exact: true }).waitFor();
  await client.locator(".ci-metrics").getByText("74.5 kg").waitFor();
  await fitsPhone(client);

  await staff.locator("[data-mon-refresh]").click();
  await row.getByText("Photo", { exact: true }).waitFor();
  assert.match(await startWeight.innerText(), /75\s*kg/);
  assert.match(await currentWeight.innerText(), /74\.5\s*kg/);
  assert.match(await liveReview.innerText(), /★/);
  await row.locator("[data-mon-edit=meal][data-slot=morning]").click();
  await staff.locator(".ci-photo img").waitFor();
  await staff.locator("#checkinDialog .ci-entry").getByText("Morning test meal", { exact: true }).waitFor();
  await staff.locator("[data-ci-tab=weekly]").click();
  assert.equal(await staff.locator("#ciWeekly [name=satisfaction]").inputValue(), "5");
  const weeklyRequest = staff.waitForRequest(base + "/api/monitor/weekly");
  await submit(staff, "#ciWeekly", "Weekly feedback saved.");
  assert.equal(Object.hasOwn((await weeklyRequest).postDataJSON(), "weight"), false);
  await staff.locator("[data-ci-tab=meal]").click();
  await staff.locator("[data-ci-slot=afternoon]").click();
  await submit(staff, "#ciMeal", "Afternoon meal recorded.");
  await staff.locator("[data-ci-tab=feedback]").click();
  await staff.locator("#ciFeedback [name=slot]").selectOption("morning");
  await staff.locator("#ciFeedback [name=text]").fill("Morning meal reviewed");
  await submit(staff, "#ciFeedback", "Coach feedback saved.");
  await staff.locator("#ciFeedback [name=slot]").selectOption("daily");
  await staff.locator("#ciFeedback [name=text]").fill("Daily check-in reviewed");
  await submit(staff, "#ciFeedback", "Coach feedback saved.");
  await client.locator("[data-ci-action=refresh]").click();
  await client.getByText("Morning meal reviewed", { exact: true }).waitFor();
  await client.getByText("Daily check-in reviewed", { exact: true }).waitFor();

  await staff.locator("[data-ci-tab=profile]").click();
  staff.once("dialog", (dialog) => dialog.accept());
  await staff.locator("[data-ci-action=revoke-link]").click();
  await staff.getByText("Private link revoked.", { exact: true }).waitFor();
  const denied = client.waitForResponse(base + "/api/monitor");
  await client.locator("[data-ci-action=refresh]").click();
  assert.equal((await denied).status(), 401);
  await client.locator("#checkinPortal [role=alert]").waitFor();
  assert.equal(await client.locator("#ciName, .ci-entry").count(), 0);
  assert.equal((await client.request.get(photo.url(), {
    headers: { Authorization: "Bearer " + new URL(link).hash.slice(1) },
  })).status(), 401);
  await staff.locator("[data-ci-action=close]").click();
  const monitor = staff.locator("#view-monitor.active");
  await monitor.locator("#monSearch").fill("Monitoring QA");
  // The afternoon entry was logged manually, so only the morning photo counts.
  await checkSummary({
    active: "1", mealsDone: "0", missing: "1", intervention: await staff.evaluate(async () => {
      const data = await api("/api/monitor");
      const record = data.clients.find(c => c.id === "qa-monitor");
      return record.alerts.some(a => a.level === "admin" || a.ownerId === currentUser.id) ? "1" : "0";
    }),
    morningPhoto: "1/1", afternoonPhoto: "0/1", weightDone: "1/1", formDone: "1/1",
  });
  await metric("mealsDone").click();
  await monitor.getByText("No matching clients", { exact: true }).waitFor();
  assert.equal(await row.count(), 0);
  await metric("active").click();
  await row.waitFor();

  const tab = async (name) => {
    const button = monitor.locator(".mon-tabs [data-mon-tab=" + name + "]");
    await button.click();
    assert.equal(await button.getAttribute("aria-pressed"), "true");
  };
  await monitor.locator("[data-mon-ai]").click();
  const ask = staff.locator("#askPdcDialog");
  await ask.locator("#askClient").selectOption("qa-monitor");
  await ask.locator("#askText").fill("Progress last 30 days");
  const answer = staff.waitForResponse(base + "/api/monitor/ask");
  await ask.locator("[type=submit]").click();
  assert.equal((await answer).status(), 200);
  await ask.locator("#askResult .ask-row").getByText("74.5 kg", { exact: true }).waitFor();
  await ask.getByRole("button", { name: "Close" }).click();

  await row.locator("[data-mon-client=qa-monitor]").click();
  assert.equal(await monitor.locator("#monClient").inputValue(), "qa-monitor");
  await monitor.locator(".mon-tiles").getByText("74.5 kg", { exact: true }).waitFor();
  await monitor.locator(".mon-tiles").getByText("-0.5 kg", { exact: true }).waitFor();
  await monitor.getByText("QA weekly feedback", { exact: true }).waitFor();
  await monitor.locator(".mon-past").filter({ hasText: "Morning test meal" }).waitFor();
  await monitor.locator(".mon-note").filter({ hasText: "Daily check-in reviewed" }).waitFor();

  await tab("reports");
  await monitor.getByRole("heading", { name: "Daily report" }).waitFor();
  await monitor.locator("[data-mon-period=weekly]").click();
  await monitor.getByRole("heading", { name: "Weekly report" }).waitFor();
  assert.equal(await monitor.locator(".mon-review h3").count(), 3);
  await monitor.locator(".review-satisfaction").getByText("100%",{exact:true}).waitFor();
  await monitor.locator(".review-satisfaction").getByText("5.0/5",{exact:true}).waitFor();
  await monitor.locator("[data-mon-review=received]").click();
  await monitor.locator("#monReviewClients").getByText("QA weekly feedback",{exact:true}).waitFor();
  await monitor.locator("[data-mon-review=baseline]").click();
  await monitor.locator("#monReviewClients").getByText("74.5 kg",{exact:true}).waitFor();
  await monitor.locator("[data-mon-collapse]").click();
  await tab("live");
  await monitor.locator("[data-mon-weekly]").click();
  await monitor.getByRole("heading", { name: "Weekly report" }).waitFor();
  for (const format of ["xlsx", "pdf"]) {
    const download = staff.waitForEvent("download");
    await monitor.locator("[data-mon-export=weekly][data-format=" + format + "]").click();
    const file = await download;
    assert.equal(file.suggestedFilename(), "PDC-weekly-" + snapshot.date + "." + format);
    const chunks = [];
    for await (const chunk of await file.createReadStream()) chunks.push(chunk);
    const bytes = Buffer.concat(chunks);
    assert.ok(bytes.length > 1000);
    if (format === "pdf") {
      assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
      assert.match(bytes.subarray(-100).toString(), /%%EOF\s*$/);
    } else {
      const { default: ExcelJS } = await import("exceljs");
      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(bytes);
      assert.equal(workbook.worksheets[0].name, "Weekly review");
      assert.equal(workbook.worksheets[0].getCell("A12").value, "100%");
      const values = workbook.getWorksheet("Client detail").getSheetValues()
        .find((cells) => cells?.[1] === "Monitoring QA");
      assert.ok(values, "Expected the test client in the weekly workbook");
      assert.deepEqual(values.slice(3, 9), [1, "2/3", 1, "1/1", 74.5, "Done"]);
    }
    await file.delete();
  }
  // A change made inside a report must be reflected in both the summary and the review list.
  await monitor.locator("[data-mon-review=received]").click();
  await monitor.locator("#monReviewClients [data-client-id=qa-monitor]").click();
  await staff.locator("#ciWeekly [name=satisfaction]").selectOption("3");
  await submit(staff, "#ciWeekly", "Weekly feedback saved.");
  await staff.locator("[data-ci-action=close]").click();
  await monitor.locator(".review-satisfaction").getByText("60%",{exact:true}).waitFor();
  await monitor.locator("[data-mon-review=review]").click();
  await monitor.locator("#monReviewClients").getByText("3/5",{exact:true}).waitFor();
  await monitor.locator("[data-mon-ai]").click();
  await ask.locator("#askText").fill("Weekly client satisfaction");
  await ask.locator("[type=submit]").click();
  await ask.locator("#askResult").getByText(/60%/).waitFor();
  await ask.locator("#askResult").getByRole("button",{name:"Monitoring QA"}).click();
  assert.equal(await staff.locator("#ciWeekly [name=satisfaction]").inputValue(), "3");
  await staff.locator("[data-ci-action=close]").click();
  await tab("team");
  await monitor.locator("[data-mon-group=leader]").click();
  await monitor.getByRole("columnheader", { name: "Team leader", exact: true }).waitFor();
  await monitor.locator("tbody tr").filter({ hasText: "Unassigned" }).waitFor();

  // A staff weigh-in alone must leave the client's weekly form open.
  await addClient("qa-weekly-form", "Weekly Survey QA", "9990001129");
  await tab("weekly");
  const surveyRow = monitor.locator("tbody tr").filter({ hasText: "Weekly Survey QA" });
  const weightEditor = surveyRow.locator(".mon-weight-edit");
  const kg = weightEditor.locator("[name=weight]");
  const refreshWeight = async (trigger) => {
    const refreshed = staff.waitForResponse(r =>
      r.request().method() === "GET" && new URL(r.url()).pathname === "/api/monitor");
    await trigger.click();
    const next = await (await refreshed).json();
    await staff.locator("#view-monitor:not([aria-busy=true])").waitFor();
    const client = next.clients.find(c => c.id === "qa-weekly-form");
    return client.weeks.find(w => w.weekStart === next.weekStart);
  };
  const saveKg = async (value) => {
    await kg.fill(String(value));
    const week = await refreshWeight(weightEditor.locator("[type=submit]"));
    assert.equal(week.weight, value);
    assert.equal(week.weightSource, "manual");
    return week;
  };
  const refreshButton = monitor.locator("[data-mon-refresh]");
  await refreshWeight(refreshButton);
  await kg.fill("72.5");
  await tab("reports");
  await tab("weekly");
  assert.equal(await kg.inputValue(),"72.5");
  await kg.fill("");
  assert.equal((await saveKg(71.5)).completed, false);
  const share = surveyRow.locator("[data-mon-edit=share]");
  await share.click();
  await staff.locator("#ciConsent [name=consent]").check();
  await submit(staff, "#ciConsent", "Consent saved.");
  await staff.locator("[data-ci-action=issue-form-link]").click();
  const formLink = await staff.locator("#ciFormLink").inputValue();
  assert.ok(formLink.startsWith(base + "/weekly-form.html#"));
  await staff.locator("[data-ci-action=close]").click();

  const survey = await browser.newPage({ viewport: { width: 390, height: 844 } });
  capture(survey);
  await survey.goto(base + "/weekly-form.html#preview");
  await survey.locator("#previewNotice").waitFor();
  assert.ok(await survey.locator("#weeklyForm [type=submit]").isDisabled());
  await fitsPhone(survey);
  const openSurvey = async (heading) => {
    await survey.goto("about:blank");
    await survey.goto(formLink).catch(() => { throw new Error("Could not open the weekly form."); });
    if (heading) await survey.getByRole("heading", { name: heading, exact: true }).waitFor();
    else await survey.locator("#weeklyForm").waitFor();
    assert.ok(survey.url() === base + "/weekly-form.html");
    await fitsPhone(survey);
  };
  await openSurvey();
  const form = survey.locator("#weeklyForm");
  assert.match(await form.locator("#clientName").innerText(), /Weekly Survey QA/);
  assert.equal(await form.locator("[name=weight]").inputValue(), "");
  assert.equal(await form.evaluate(node => node.checkValidity()), false);
  await form.locator("[name=weight]").fill("70.9");
  for (const [name, value] of [["satisfaction", 4], ["support", 5]]) {
    const radio = survey.locator(`input[name=${name}][value="${value}"]`);
    await form.locator("label").filter({ has: radio }).click();
    assert.ok(await radio.isChecked());
  }
  const review = "The weekly meal planner was useful.";
  const comments = "Please suggest breakfast options for travel.";
  await form.locator("[name=review]").fill(review);
  await form.locator("[name=comments]").fill(comments);
  assert.equal(await form.evaluate(node => node.checkValidity()), true);
  const sent = survey.waitForResponse(base + "/api/monitor/weekly-form");
  await form.locator("[type=submit]").click();
  const response = await sent;
  assert.equal(response.status(), 200);
  const body = response.request().postDataJSON();
  for (const key of ["clientId", "date", "diet", "water", "exercise", "energy", "sleep"])
    assert.ok(!Object.hasOwn(body, key), "Unexpected field in client submission: " + key);
  await survey.getByRole("heading", { name: "Thank you!", exact: true }).waitFor();
  await openSurvey("Feedback already received");
  assert.equal(await form.count(), 0);

  const submitted = await refreshWeight(refreshButton);
  assert.equal(submitted.weightSource, "client");
  assert.equal(submitted.weight, 70.9);
  assert.equal(await kg.inputValue(), "70.9");
  const corrected = await saveKg(70.8);
  for (const week of [submitted, corrected]) {
    assert.ok(week.completed);
    assert.equal(week.formSource, "client");
    assert.equal(week.satisfaction, 4);
    assert.equal(week.support, 5);
    assert.equal(week.review, review);
    assert.equal(week.comments, comments);
  }
  await share.click();
  staff.once("dialog", dialog => dialog.accept());
  await staff.locator("[data-ci-action=revoke-form-link]").click();
  await staff.locator("[data-ci-action=revoke-form-link]").waitFor({ state: "hidden" });
  await staff.locator("[data-ci-action=close]").click();
  await openSurvey("Link unavailable");
  await survey.close();

  // Live shows client satisfaction (4), distinct from coach support (5), even after a weight correction.
  await tab("live");
  const surveyReview = surveyRow.locator(".mon-star-review");
  assert.match(await surveyRow.locator(".mon-current-weight").innerText(), /70\.8\s*kg/);
  assert.ok((await surveyReview.innerText()).includes(review));
  const rating = [await surveyReview.innerText(), await surveyReview.ariaSnapshot()].join(" ");
  assert.match(rating, /4\s*(?:\/|out of)\s*5|(?:^|[^★])★★★★(?!★)/);
  await surveyReview.click();
  const reviewDialog = staff.locator("#checkinDialog");
  await reviewDialog.getByText(review,{exact:true}).waitFor();
  await reviewDialog.getByText(comments,{exact:true}).waitFor();
  assert.equal(await reviewDialog.locator("form").count(),0);
  await reviewDialog.locator("[data-ci-action=close]").click();

  await tab("settings");
  const settings = monitor.locator("#monSettings");
  await settings.locator("[name=morning]").fill("09:35");
  await settings.locator("[name=feedbackMode]").selectOption("meal");
  await settings.locator("[name=weightDay]").selectOption("4");
  await settings.locator("[name=adminAfter]").fill("5");
  const saved = staff.waitForResponse(base + "/api/monitor/settings");
  await settings.locator("[type=submit]").click();
  assert.equal((await saved).status(), 200);
  await staff.getByText("Monitoring settings saved.", { exact: true }).waitFor();
  await staff.reload();
  await tab("settings");
  assert.equal(await settings.locator("[name=morning]").inputValue(), "09:35");
  assert.equal(await settings.locator("[name=feedbackMode]").inputValue(), "meal");
  assert.equal(await settings.locator("[name=weightDay]").inputValue(), "4");
  assert.equal(await settings.locator("[name=adminAfter]").inputValue(), "5");

  await staff.setViewportSize({ width: 390, height: 844 });
  await fitsPhone(staff);
  for (const name of ["live", "pending", "food", "feedback", "weekly", "progress", "team", "reports"]) {
    await tab(name);
    await fitsPhone(staff);
  }
  assert.deepEqual(errors, []);
  console.log("Monitoring, private check-in, photos, feedback, both weight entry routes, form links, revocation, AI, exports and settings passed.");
} finally {
  await browser.close();
}
