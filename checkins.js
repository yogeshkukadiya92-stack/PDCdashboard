// The same forms serve the staff dashboard and the isolated client page.
// Client links are bearer credentials. Keep them out of request URLs and storage.
(() => {
  const portal = document.querySelector("#checkinPortal");
  const base = "/api/monitor";
  const slots = ["morning", "afternoon", "evening"];
  const names = { daily: "Daily", morning: "Morning", afternoon: "Afternoon", evening: "Evening" };
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
  const dateLabel = (date) => new Date(date).toLocaleDateString("en-IN", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata",
  });
  const timeLabel = (date) => new Date(date).toLocaleTimeString("en-IN", {
    hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
  });
  const kg = (value) => value == null ? "—" : escape(value) + " kg";
  const field = (label, control) => `<label>${label}${control}</label>`;
  const number = (name, label, value, min, max, decimal = false, required = true) =>
    field(label, `<input name="${name}" type="number" value="${escape(value)}" min="${min}" max="${max}"
      step="${decimal ? "any" : "1"}" inputmode="${decimal ? "decimal" : "numeric"}" ${required ? "required" : ""}>`);
  const textarea = (name, value, len = 1000) =>
    `<textarea rows="2" name="${name}" maxlength="${len}">${escape(value)}</textarea>`;
  const button = (action, label, kind = "") =>
    `<button type="button" data-ci-action="${action}" class="${kind}">${label}</button>`;
  const submit = (text) => `<button class="ci-primary" type="submit">${text}</button>`;
  const option = (value, label, current, disabled = false) =>
    `<option value="${escape(value)}" ${current === value ? "selected" : ""} ${disabled ? "disabled" : ""}>${escape(label)}</option>`;
  const info = (text) => `<p class="ci-hint">${text}</p>`;
  const serviceLabels = { active: "Service active", paused: "Service paused", stopped: "Service stopped", outside: "Outside plan" };
  const serviceActions = { active: ["pause", "stop"], paused: ["resume", "stop"], stopped: ["resume"] };
  const actionLabels = { pause: "Pause service", stop: "Stop service", resume: "Resume service" };
  const weeklyHabits = w =>
    [["Diet",w.diet,"%"],["Energy",w.energy,"/5"],["Sleep",w.sleep,"/5"],["Water",w.water," L/day"],["Exercise",w.exercise," min/day"]]
      .filter(([,value])=>value!=null).map(([label,value,unit])=>label+" "+escape(value)+unit).join(" · ");

  // Convert locally before upload, removing camera metadata and reducing phone photos.
  async function preparePhoto(file) {
    if (!file?.size) throw new Error("Choose a photo first.");
    if (file.size > 20_000_000 || !/^image\/(jpeg|webp|png|heic|heif)$/i.test(file.type))
      throw new Error("Choose a camera photo, JPEG, PNG or WebP file under 20 MB.");
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode().catch(() => {
        throw new Error("Your browser could not open this photo. Please try a JPEG or PNG.");
      });
      const canvas = document.createElement("canvas");
      for (const side of [1280, 960, 640]) {
        const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        for (const quality of [0.83, 0.72, 0.6]) {
          const encoded = canvas.toDataURL("image/jpeg", quality);
          if (encoded.startsWith("data:image/jpeg;base64,") && encoded.length <= 266_666)
            return encoded;
        }
      }
      throw new Error("Please choose a smaller photo.");
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  let active;
  class Checkin {
    constructor(root, token = "") {
      this.root = root;
      this.token = token;
      this.urls = [];
      this.tab = "meal";
      this.slot = "";
      this.link = "";
      this.formLink = "";
      this.busy = false;
      this.root.onclick = (ev) => this.click(ev);
      this.root.oninput = (ev) => {
        if (ev.target.form) ev.target.form.dataset.edited = "true";
      };
      this.root.onsubmit = (ev) => this.submit(ev);
      this.root.onchange = (ev) => this.change(ev);
    }
    clearPhotos() {
      this.viewer?.close();
      this.urls.forEach((url) => URL.revokeObjectURL(url));
      this.urls = [];
      this.preview = null;
    }
    canLeave() {
      return !this.root.querySelector("form[data-edited]") || confirm("Discard your unsaved changes?");
    }
    close(message = "") {
      if (active !== this) return;
      this.clearPhotos();
      this.token = "";
      this.link = "";
      this.formLink = "";
      this.data = this.client = null;
      this.root.onclick = this.root.onchange = this.root.onsubmit = this.root.oninput = null;
      active = null;
      if (portal) {
        portal.innerHTML = `<h1>My check-in</h1><p class="ci-message" role="alert">${escape(message)}</p>`;
      } else {
        this.root.close();
        this.root.remove();
      }
    }
    async request(path, body, image = false) {
      const options = body ? { method: "POST", body: JSON.stringify(body) } : {};
      if (!portal && !image) return api(base + path, options);
      const response = await fetch(base + path, {
        ...options,
        credentials: portal ? "omit" : "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: {
          ...(portal ? { Authorization: "Bearer " + this.token } : {}),
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
      });
      if (image && response.ok) return response.blob();
      const data = await response.json();
      if (!response.ok) {
        const error = new Error(data.error || "Please retry.");
        if (portal && [401, 403, 410].includes(response.status)) this.close(error.message);
        throw error;
      }
      return data;
    }
    setData(data) {
      this.data = data;
      this.date = data.date;
      this.manage = !portal && ["admin", "manager"].includes(data.role);
      this.access = data.access || {};
      this.client = data.clients.find((c) => c.id === this.id);
      if (!this.client) throw new Error("This client is no longer available.");
      const plan = this.client.service;
      this.serviceState = plan?.currentState ?? plan?.state;
      this.hold = [this.serviceState, plan?.state, String(this.client.status).toLowerCase()]
        .find(state => state === "paused" || state === "stopped") || (this.client.profile.paused ? "paused" : "");
      this.actions = this.manage && this.date === data.today ? serviceActions[this.serviceState] || [] : [];
      if (this.hold) this.link = this.formLink = "";
      this.day = this.client.days.find((d) => d.date === this.date) || { meals: {}, feedback: [] };
      this.week = this.client.weeks.find((w) => w.weekStart === data.weekStart) || {};
      this.slot ||= slots.find((key) => !this.day.meals[key]) || slots[0];
    }
    async reload() {
      let next;
      if (!portal) next = await window.monitorRefresh();
      if (active !== this) return;
      if (portal || !next || next.date !== this.date)
        next = await this.request(portal ? "" : "?date=" + encodeURIComponent(this.date));
      if (active !== this) return;
      this.setData(next);
      this.render();
    }
    status(message, error = false) {
      const status = this.root.querySelector("#ciStatus");
      if (!status) return;
      status.textContent = message;
      status.classList.toggle("ci-error", error);
      if (message) status.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
    async run(action) {
      if (this.busy || this !== active) return;
      this.busy = true;
      this.root.setAttribute("aria-busy", "true");
      try {
        const message = await action();
        if (this === active) this.status(message || "");
      } catch (error) {
        if (this === active) this.status(error.message, true);
      } finally {
        this.root.removeAttribute("aria-busy");
        this.submitted = null;
        this.busy = false;
      }
    }
    async save(action, fields, message) {
      const result = await this.request("/" + action, { clientId: this.id, date: this.date, ...fields });
      if (this !== active) return;
      if (action === "issue-link") this.link = location.origin + "/checkin.html#" + result.token;
      if (action === "issue-form-link") this.formLink = location.origin + "/weekly-form.html#" + result.token;
      if (action === "revoke-link" || fields.consent === false) this.link = "";
      if (action === "revoke-form-link" || fields.consent === false) this.formLink = "";
      // Separate saves must not clear in-progress responses on the same tab.
      const pending = [...this.root.querySelectorAll("form[data-edited]")].filter((form) =>
        form !== this.submitted && form.id !== "ciMeal" &&
        !(form.id === "ciWeight" && this.submitted?.id === "ciWeekly"));
      try {
        await this.reload();
        for (const draft of pending) {
          const replacement = this.root.querySelector("#" + draft.id);
          if (!this.hold && replacement && !replacement.querySelector("fieldset:disabled"))
            replacement.replaceWith(draft);
        }
      } catch (error) {
        if (["issue-link","issue-form-link"].includes(action) && this === active) this.render();
        throw new Error("Saved. Refresh to see the latest information. " + error.message);
      }
      return message;
    }
    async loadPhoto(element, photoId) {
      try {
        const blob = await this.request("/photo/" + encodeURIComponent(photoId), null, true);
        if (this !== active || !element.isConnected) return;
        const url = URL.createObjectURL(blob);
        this.urls.push(url);
        const image = new Image();
        image.alt = names[this.slot] + " meal";
        image.src = url;
        element.replaceChildren(image);
        element.disabled = false;
      } catch {
        element.textContent = "Photo unavailable";
      }
    }
    viewPhoto(image) {
      if (!image) return;
      const viewer = document.createElement("dialog");
      viewer.className = "ci ci-viewer";
      viewer.setAttribute("aria-label", image.alt);
      viewer.append(image.cloneNode());
      viewer.insertAdjacentHTML("beforeend", button("dismiss", "Close photo"));
      viewer.querySelector("button").onclick = () => viewer.close();
      viewer.onclose = () => viewer.remove();
      this.viewer = viewer;
      document.body.append(viewer);
      viewer.showModal();
    }
    feedbackList(day) {
      if (!day.feedback.length) return info("No coach feedback recorded for this day.");
      return day.feedback.map((note) => `
        <div class="ci-entry">
          <strong>${names[note.slot]} · ${escape(note.by)}</strong>
          <small>${timeLabel(note.at)} IST</small>
          <p>${escape(note.text)}</p>
        </div>`).join("");
    }
    meal() {
      const { meals } = this.day;
      const meal = meals[this.slot];
      const hasPhoto = !!meal?.photoId;
      const allowed = !!this.client.profile.consent;
      const count = slots.filter((s) => meals[s]).length;
      const action = !portal && !meal ? "Mark received" : hasPhoto ? "Replace photo" : "Save photo";
      return `
        <div class="ci-row"><h3>Food photos</h3><strong>${count} of 3 recorded</strong></div>
        <div class="ci-slots">${slots.map((slot) => `
          <button type="button" data-ci-slot="${slot}" aria-pressed="${slot === this.slot}">
            ${names[slot]}
            <span>${meals[slot] ? (meals[slot].photoId ? "Photo added" : "Recorded")
              : this.data.settings[slot] + " IST"}</span>
          </button>`).join("")}
        </div>
        ${meal ? `<div class="ci-entry">
          <strong>${names[this.slot]} · ${escape(meal.by)}</strong>
          <small>${timeLabel(meal.at)} IST · ${hasPhoto ? "Photo" : "Manual entry"}</small>
          ${meal.note ? `<p>${escape(meal.note)}</p>` : ""}
        </div>` : ""}
        ${hasPhoto ? `<button class="ci-photo" type="button" data-ci-action="view" aria-label="Enlarge ${this.slot} photo" disabled>Loading photo…</button>` : ""}
        ${!allowed && !this.hold ? info(this.manage ? "Save the client’s consent in Profile before uploading photos." : "Photo upload requires recorded client consent.") : ""}
        ${!this.hold && (allowed || (!meal && !portal)) ? `
          <form id="ciMeal">
            ${allowed ? field(`${names[this.slot]} photo${!portal && !meal ? " (optional)" : ""}`,
              `<input name="photo" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" ${portal || meal ? "required" : ""}>`) : ""}
            <img class="ci-preview" alt="Selected meal" hidden>
            ${field("Meal note (optional)", textarea("note", meal?.note))}
            <div class="ci-row">
              ${!portal && !meal ? info("Leave the photo empty to record a manual check-in.") : ""}
              ${submit(action)}
            </div>
          </form>` : ""}
        ${portal || this.access.feedback ? `<div class="ci-row"><h3>Coach feedback</h3>${portal || this.hold ? "" : button("comment", "Add feedback")}</div>
        ${this.feedbackList(this.day)}` : ""}`;
    }
    feedback() {
      if (this.hold) return `<h3>Coach feedback</h3>${this.feedbackList(this.day)}`;
      const mealMode = this.data.settings.feedbackMode === "meal";
      const selected = (this.day.meals[this.feedbackSlot] && this.feedbackSlot) || (mealMode && slots.find((slot) =>
        this.day.meals[slot] && !this.day.feedback.some((note) => note.slot === slot))) || "daily";
      return `
        <h3>Coach feedback</h3>
        <form id="ciFeedback">
          ${field("Feedback for", `<select name="slot">${["daily", ...slots].map((slot) => {
            const missing = slot !== "daily" && !this.day.meals[slot];
            return option(slot, names[slot] + (missing ? " · no meal recorded" : ""), selected, missing);
          }).join("")}</select>`)}
          ${info(mealMode ? "Review each recorded meal separately to complete today’s feedback." : "The client can read this feedback in their portal.")}
          ${field("Feedback for the client", '<textarea name="text" maxlength="3000" rows="3" required></textarea>')}
          <div class="ci-row">${submit("Save feedback")}</div>
        </form>
        ${this.feedbackList(this.day)}`;
    }
    weight() {
      const week = this.week;
      const summary = this.client.weightSummary;
      const start = summary?.start ?? this.client.profile.startWeight;
      const latest = summary?.latest;
      const source = week.weightSource === "client" ? "Entered by client" : week.weightSource === "manual" ? "Entered by staff" : "Recorded";
      const hint = week.weight != null ? source+" · "+dateLabel(week.weightDate || week.date)
        : latest ? "Last recorded "+kg(latest.weight)+" · "+dateLabel(latest.date) : "";
      if (this.hold) return `
        <div class="ci-row"><span>Starting weight</span><strong>${kg(start)}</strong></div>
        <div class="ci-row"><span>Current weight</span><strong>${kg(week.weight)}</strong></div>
        ${hint ? info(hint) : ""}`;
      return `
        <form id="ciWeight">
          <div class="ci-row">
            <div class="ci-start-weight">Starting weight<strong>${kg(start)}</strong>${summary?.inferred ? "<small>First log</small>" : ""}</div>
            ${number("weight", "Current weight (kg)", week.weight, 1, 500, true)}
            ${submit("Save weight")}
          </div>
          ${hint ? info(hint) : ""}
        </form>`;
    }
    review() {
      const {satisfaction,review,comments,formDate,date} = this.week;
      const rated = Number.isInteger(satisfaction) && satisfaction>=1 && satisfaction<=5;
      const stars = rated ? `<span class="ci-stars" aria-hidden="true">${"★".repeat(satisfaction)}${"☆".repeat(5-satisfaction)}</span> ${satisfaction}/5` : "Not rated";
      return `<div class="ci-row"><h3>Overall satisfaction</h3><strong>${stars}</strong></div>
        ${info("Submitted "+dateLabel(formDate || date))}
        ${review ? `<section><h3>Client review</h3><p class="ci-text">${escape(review)}</p></section>` : ""}
        ${comments ? `<section><h3>Feedback for the coach</h3><p class="ci-text">${escape(comments)}</p></section>` : ""}
        ${!review && !comments ? info("No written feedback.") : ""}`;
    }
    weekly() {
      const week = this.week;
      if (this.hold) {
        const answers = [week.support != null ? "Coach support " + escape(week.support) + "/5" : "", weeklyHabits(week)];
        return `<h3>Week of ${dateLabel(this.data.weekStart)}</h3>
          ${this.weight()}
          ${week.completed ? this.review() + info(answers.filter(Boolean).join(" · ")) : info("No weekly form received.")}`;
      }
      const required = key => !week.completed || week[key] != null;
      const rating = (key, label, meanings) => field(label,
        `<select name="${key}" ${key==="satisfaction" || key==="support" || required(key) ? "required" : ""}>${option("", required(key) || key==="satisfaction" ? "Rate 1–5" : "Not rated", week[key] ?? "")}
         ${[1, 2, 3, 4, 5].map((n) => option(n, meanings ? n + " · " + meanings[n - 1] : n + " / 5", week[key])).join("")}</select>`);
      return `
        <h3>Week of ${dateLabel(this.data.weekStart)}</h3>
        ${this.weight()}
        <form id="ciWeekly">
          <div class="ci-row"><h3>Weekly feedback</h3><strong>${week.completed ? "Submitted" : "Pending"}</strong></div>
          ${info("Save weight separately or enter it above and save with feedback.")}
          ${rating("satisfaction", "Overall satisfaction", [
            "Very dissatisfied", "Dissatisfied", "Neutral", "Satisfied", "Very satisfied",
          ])}
          ${info("Weekly averages · Rate energy, sleep and support from 1 (poor) to 5 (excellent).")}
          <div class="ci-grid">
            ${number("diet", "Diet followed (%)", week.diet, 0, 100, true, required("diet"))}
            ${number("water", "Water (litres/day)", week.water, 0, 20, true, required("water"))}
            ${number("exercise", "Exercise (min/day)", week.exercise, 0, 1440, false, required("exercise"))}
            ${rating("energy", "Energy level")}
            ${rating("sleep", "Sleep quality")}
            ${rating("support", "Coach support")}
          </div>
          ${field("Client review (optional)", textarea("review", week.review, 2000))}
          ${field("Feedback for the coach (optional)", textarea("comments", week.comments, 3000))}
          <div class="ci-row">${submit(week.completed ? "Update weekly feedback" : "Save weekly feedback")}</div>
        </form>`;
    }
    progress() {
      const { profile, weeks, days } = this.client;
      const weekly = [...weeks].sort((a, b) => b.weekStart.localeCompare(a.weekStart));
      const latest = weekly.find((week) => week.weight != null);
      const feedback = days.filter((day) => day.feedback.length).sort((a, b) => b.date.localeCompare(a.date));
      return `
        <h3>My progress</h3>
        ${profile.goal ? `<p class="ci-text">${escape(profile.goal)}</p>` : ""}
        <div class="ci-metrics">
          <div>Starting<strong>${kg(profile.startWeight)}</strong></div>
          <div>Last logged<strong>${kg(latest?.weight)}</strong></div>
          <div>Target<strong>${kg(profile.targetWeight)}</strong></div>
        </div>
        <h3>Weekly history</h3>
        ${weekly.map((w) => `
          <div class="ci-entry"><strong>Week of ${dateLabel(w.weekStart)}</strong>
            <small>${kg(w.weight)}</small>
            ${w.completed ? `<p>Overall satisfaction ${w.satisfaction == null ? "not rated" : escape(w.satisfaction) + "/5"} · Coach support ${escape(w.support)}/5</p>
              ${weeklyHabits(w)}
              ${w.review ? `<p><strong>Review</strong> ${escape(w.review)}</p>` : ""}
              ${w.comments ? `<p>${escape(w.comments)}</p>` : ""}` : ""}
          </div>`).join("") || info("Your weekly check-ins will appear here.")}
        <h3>Coach feedback · Last 90 days</h3>
        ${feedback.map((day) => `<h4>${dateLabel(day.date)}</h4>${this.feedbackList(day)}`).join("") || info("No coach feedback in this period.")}`;
    }
    consentForm() {
      return `<form id="ciConsent">
        <h3>Client consent</h3>
        <label class="ci-check"><input type="checkbox" name="consent" ${this.tab==="share" ? "required" : ""} ${this.client.profile.consent ? "checked" : ""}>The client has agreed to share meal photos and check-ins with their coaching team.</label>
        <div class="ci-row">${submit("Save consent")}</div>
      </form>`;
    }
    share() {
      const {consent,formLinkExpiresAt:expires}=this.client.profile;
      const linked=expires && Date.parse(expires)>Date.now();
      const local=["127.0.0.1","localhost","[::1]"].includes(location.hostname);
      return `<div class="ci-row"><h3>Weekly feedback form</h3>
          <a href="/weekly-form.html#preview" target="_blank" rel="noopener noreferrer">Preview form ↗</a></div>
        <p>Collect weight, ratings, a review and feedback once a week. Anyone with this link can submit for this client. Share it privately.</p>
        ${this.week.completed ? info("Feedback received this week. The form opens again on Monday while the link is active.") : ""}
        ${!this.client.active ? info("An active plan is required to create a form link.") : !consent ? this.consentForm() : ""}
        ${local ? '<div class="ci-alert">This address works only on this computer. Use your hosted HTTPS address for clients on other devices.</div>' : ""}
        ${consent && this.client.active || linked ? `<section class="ci-share">
          ${info(linked ? "Link expires " + dateLabel(expires) + " at " + timeLabel(expires) + " IST." : "The link lasts up to 30 days or until the plan ends. It only opens this form.")}
          ${this.formLink ? `<label>Copy the private link before closing<input id="ciFormLink" readonly autocomplete="off" value="${escape(this.formLink)}"></label>` : ""}
          <div class="ci-row">
            ${this.formLink ? button("copy-form","Copy form link","ci-primary") :
              this.client.active && consent ? button("issue-form-link",linked?"Replace form link":"Create form link","ci-primary") : ""}
            ${linked ? button("revoke-form-link","Revoke form link","ci-danger") : ""}
          </div>
        </section>` : ""}`;
    }
    service() {
      const { service: plan, startDate, endDate } = this.client;
      const { months, elapsed, remaining, total } = plan;
      const dates = [startDate, endDate].map(date => date ? dateLabel(date) : "—").join(" – ");
      const actionRow = this.actions.map(action =>
        button(action, actionLabels[action], action === "stop" ? "ci-danger" : "ci-primary")).join("");
      const description = !actionRow ? "Open an active, paused or stopped plan for today to manage service."
        : this.hold ? "Resuming extends the end date by the number of days on hold. Create new check-in and weekly form links after resuming."
        : "Pausing or stopping freezes the day count, blocks check-ins, stops reminders and revokes both client links. Saved records stay available.";
      return `
        <div class="ci-row"><h3>${months ? escape(months) + "-month " : ""}PDC plan</h3>
          ${this.hold ? "" : `<strong>${serviceLabels[this.serviceState]}</strong>`}
        </div>
        <p>${dates}</p>
        ${elapsed != null && total != null ? `<div class="ci-row ci-days">
          <strong>Day ${escape(elapsed)}/${escape(total)}</strong><span>${escape(remaining)} ${remaining === 1 ? "day" : "days"} left</span>
        </div>` : ""}
        ${info(description)}
        ${actionRow ? `<div class="ci-row ci-service-actions">${actionRow}</div>` : ""}`;
    }
    changeService(action) {
      if (this.tab !== "service" || !this.actions.includes(action)) return;
      const effect = action === "resume"
        ? "Coaching and reminders will resume. The end date moves by the days on hold. Old links stay disabled."
        : "Check-ins and reminders will stop. The day count will freeze and both client links will be revoked.";
      if (!confirm(`${actionLabels[action]} for ${this.client.name}?\n\n${effect}`)) return;
      return this.run(async () => {
        try {
          await this.request("/service", { clientId: this.id, date: this.date, action, expectedState: this.serviceState });
        } catch (error) {
          // Another manager may have changed the service while this dialog was open.
          if (active === this) await this.reload();
          throw error;
        }
        if (active !== this) return;
        this.link = this.formLink = "";
        this.actions = [];
        window.dispatchEvent(new CustomEvent("pdc:service", { detail: { clientId: this.id, action } }));
        const message = { pause: "Service paused.", stop: "Service stopped.", resume: "Service resumed." }[action];
        try {
          if (window.crmRefresh) await window.crmRefresh();
          else await window.monitorRefresh();
          showToast(message);
        } catch {
          showToast(message + " Refresh to load the latest client details.");
        } finally {
          this.close();
        }
      });
    }
    profile() {
      const p = this.client.profile;
      const editable = this.manage && !this.hold;
      const assignment = (key, title, roles) => {
        const users = this.data.users.filter((user) => user.active && roles.includes(user.role));
        const current = p[key];
        return field(title, `<select name="${key}">${option("", "Unassigned", current)}
          ${current && !users.some((u) => u.id === current) ? option(current, "Inactive · reassign", current) : ""}
          ${users.map((u) => option(u.id, u.name + " · " + u.role, current)).join("")}
        </select>`);
      };
      const linked = p.linkExpiresAt && Date.parse(p.linkExpiresAt) > Date.now();
      return `
        <form id="ciProfile">
          <div class="ci-row"><h3>Coaching plan</h3>${this.actions.length ? button("service", "Manage service") : ""}</div>
          <fieldset class="ci-grid" ${editable ? "" : "disabled"}>
            ${number("startWeight", "Starting weight (kg)", p.startWeight, 1, 500, true, false)}
            ${number("targetWeight", "Target weight (kg)", p.targetWeight, 1, 500, true, false)}
            ${field("Health goals", textarea("goal", p.goal))}
            ${assignment("coachId", "Coach", ["coach", "nutritionist", "admin", "manager"])}
            ${assignment("nutritionistId", "Nutritionist", ["nutritionist"])}
            ${assignment("leaderId", "Team leader", ["teamleader"])}
          </fieldset>
          ${editable ? `<div class="ci-row">${submit("Save profile")}</div>` : ""}
        </form>
        ${editable ? this.consentForm() : ""}
        ${editable && this.access.fullLink ? `
          <section class="ci-share">
            <h3>Private check-in link</h3>
            ${info("Anyone with this link can see this client’s progress and submit updates. Share it privately with this client only.")}
            ${!p.consent ? info("Record client consent first.") : ""}
            ${p.consent && !this.client.active ? info("The client needs an active plan to use this link.") : ""}
            ${linked ? info("Link expires " + dateLabel(p.linkExpiresAt) + " at " + timeLabel(p.linkExpiresAt) + " IST.") : ""}
            ${linked || (p.consent && this.client.active) ? `<div class="ci-row">
              ${p.consent && this.client.active ? button("issue-link", linked ? "Replace private link" : "Create private link", "ci-primary") : ""}
              ${linked ? button("revoke-link", "Revoke link", "ci-danger") : ""}
            </div>` : ""}
            ${this.link ? `
              ${field("Copy now, before closing", `<input readonly id="ciLink" value="${escape(this.link)}" autocomplete="off">`)}
              ${button("copy", "Copy link")}
              ${["127.0.0.1", "localhost", "[::1]"].includes(location.hostname)
                ? info("This local test link only works on this computer. Use the hosted HTTPS address for clients.") : ""}
            ` : ""}
          </section>` : ""}`;
    }
    render() {
      this.clearPhotos();
      const tabs = portal
        ? { meal: "Meals", weekly: "Weekly check-in", progress: "Progress" }
        : { meal: "Meals", feedback: "Feedback", weekly: "Weekly", profile: "Profile" };
      if (!portal) {
        if (!this.access.food) delete tabs.meal;
        if (!this.access.feedback) delete tabs.feedback;
        if (!this.access.weekly) delete tabs.weekly;
      }
      if (this.hold && this.tab === "share") this.tab = "profile";
      const service = this.manage && this.client.service && this.tab === "service";
      const sharing = this.manage && this.access.weekly && this.tab === "share";
      const quick = !portal && this.access.weekly && (this.tab === "weight" || (this.tab === "review" && this.week.completed));
      if (!service && !sharing && !quick && !Object.hasOwn(tabs, this.tab)) this.tab = portal ? "meal" : "profile";
      this.root.classList.toggle("ci-form-link",sharing);
      this.root.classList.toggle("ci-quick",!!service || quick);
      this.root.classList.toggle("ci-blocked",!!this.hold);
      const reminders = portal ? this.client.alerts.filter((a) => slots.includes(a.type) || ["weight","form"].includes(a.type)) : [];
      const heading = portal ? "h1" : "h2";
      this.root.innerHTML = `
        <div class="ci-header">
          <div>
            <${heading} id="ciName">${escape(this.client.name)}</${heading}>
            <p>${sharing || quick ? "Week of " + dateLabel(this.data.weekStart) : dateLabel(this.date) + (portal ? " · My check-in" : service ? " · PDC service" : " · Client check-in")}</p>
          </div>
          ${button("close", portal ? "Finish" : "Close")}
        </div>
        ${this.hold ? `<div class="ci-hold" role="status">
          <strong>${serviceLabels[this.hold]}</strong>${this.client.service?.since ? " · Frozen since " + dateLabel(this.client.service.since) : ""}
          ${service ? "" : " · Read only"}
        </div>` : ""}
        ${reminders.length ? `<div class="ci-alert"><strong>Updates due</strong>
          ${reminders.map((a) => escape(a.label)).join(" · ")}</div>` : ""}
        <nav class="ci-tabs" aria-label="Check-in sections" ${service || sharing || quick || Object.keys(tabs).length<2?"hidden":""}>
          ${Object.entries(tabs).map(([key, label]) => `<button type="button" data-ci-tab="${key}" aria-pressed="${key === this.tab}">${label}</button>`).join("")}
        </nav>
        <div class="ci-surface">
          <p id="ciStatus" role="status" aria-live="polite"></p>
          ${this[this.tab]()}
        </div>
        ${portal ? `<footer><div id="ciReminders"></div>${button("refresh", "Refresh")}</footer>` : ""}`;
      const image = this.root.querySelector(".ci-photo");
      if (image && this.client.profile.consent) this.loadPhoto(image, this.day.meals[this.slot].photoId);
      else if (image) image.textContent = "Photo unavailable";
      if (portal) {
        const spot = this.root.querySelector("#ciReminders");
        if (this.reminders) spot.replaceWith(this.reminders);
        else {
          this.reminders = spot;
          window.mountReminders?.(spot, { token: this.token });
        }
      }
    }
    change(event) {
      if (event.target.name !== "photo") return;
      const form = event.target.form;
      const file = event.target.files[0];
      const preview = form.querySelector(".ci-preview");
      preview.hidden = true;
      if (this.preview) {
        URL.revokeObjectURL(this.preview);
        this.urls = this.urls.filter((url) => url !== this.preview);
        this.preview = null;
        preview.removeAttribute("src");
      }
      if (!portal && !this.day.meals[this.slot])
        form.querySelector("button[type=submit]").textContent = file ? "Save photo" : "Mark received";
      if (!file) return;
      if (file.size > 20_000_000) return this.status("Choose a photo under 20 MB.", true);
      const url = this.preview = URL.createObjectURL(file);
      this.urls.push(url);
      preview.src = url;
      preview.onload = () => { preview.hidden = false; };
    }
    click(event) {
      const target = event.target.closest("button[type=button]");
      if (!target || this.busy) return;
      const { ciAction: action, ciTab: tab, ciSlot: slot } = target.dataset;
      if (action === "close") {
        if (this.canLeave()) this.close("Check-in closed. Use your original private link to return.");
        return;
      }
      if (action === "view") return this.viewPhoto(target.querySelector("img"));
      if (action === "refresh") {
        if (!this.canLeave()) return;
        return this.run(() => this.reload());
      }
      if (!this.hold && this.access.feedback && action === "comment") {
        if (!this.canLeave()) return;
        this.feedbackSlot = this.data.settings.feedbackMode === "meal" && this.day.meals[this.slot] ? this.slot : "daily";
        this.tab = "feedback";
        this.render();
        this.root.querySelector("#ciFeedback textarea").focus();
        return;
      }
      if (tab || slot) {
        if (tab === this.tab || slot === this.slot) return;
        if (!this.canLeave()) return;
        if (tab) this.tab = tab;
        if (slot) this.slot = slot;
        this.render();
        const control = this.root.querySelector(tab ? ".ci-tabs [aria-pressed=true]" : ".ci-slots [aria-pressed=true]");
        control.focus({ preventScroll: true });
        if (!portal) this.root.scrollTop = 0;
        return;
      }
      if (!this.manage) return;
      if (action === "service" && this.actions.length) {
        if (!this.canLeave()) return;
        this.tab = "service";
        this.render();
        this.root.scrollTop = 0;
        this.root.querySelector('[data-ci-action="close"]').focus({ preventScroll: true });
        return;
      }
      if (this.actions.includes(action)) return this.changeService(action);
      if (this.hold) return;
      if (action === "copy" || action === "copy-form") return this.run(async () => {
        const formOnly = action==="copy-form";
        try {
          await navigator.clipboard.writeText(formOnly ? this.formLink : this.link);
          return formOnly ? "Form link copied." : "Private link copied.";
        } catch {
          const input = this.root.querySelector(formOnly ? "#ciFormLink" : "#ciLink");
          input.focus();
          input.select();
          return "Select Copy to copy the highlighted link.";
        }
      });
      if (action === "issue-form-link") {
        const expires=this.client.profile.formLinkExpiresAt;
        if (expires && Date.parse(expires)>Date.now() && !confirm("Replace the weekly form link? The previous form link will stop working.")) return;
        return this.run(() => this.save(action, {}, "Form link ready."));
      }
      if (action === "revoke-form-link" && confirm("Revoke this weekly form link now?"))
        return this.run(() => this.save(action, {}, "Form link revoked."));
      if (action === "issue-link") {
        const current = this.client.profile.linkExpiresAt;
        if (current && Date.parse(current) > Date.now() && !confirm("Replace the private link? The previous link will stop working.")) return;
        this.run(async () => {
          await this.save(action, {}, "Private link ready.");
          if (active === this) this.root.querySelector("#ciLink")?.focus();
        });
      }
      if (action === "revoke-link" && confirm("Revoke this client’s private link now?"))
        this.run(() => this.save(action, {}, "Private link revoked."));
    }
    submit(event) {
      event.preventDefault();
      if (this.busy || this.hold) return;
      const form = event.target;
      this.submitted = form;
      const data = Object.fromEntries(new FormData(form));
      this.run(async () => {
        if (form.id === "ciMeal") {
          if (this.day.meals[this.slot]?.photoId && !confirm("Replace the saved photo for this meal?")) return;
          const payload = { note: data.note, slot: this.slot };
          if (data.photo?.size) {
            this.status("Preparing photo…");
            payload.photo = await preparePhoto(data.photo);
          } else if (portal || this.day.meals[this.slot]) {
            throw new Error("Choose a photo first.");
          }
          if (active !== this) return;
          return this.save("meal", payload, names[this.slot] + " meal recorded.");
        }
        if (form.id === "ciFeedback") {
          if (!data.text.trim()) throw new Error("Write feedback before saving.");
          return this.save("feedback", data, "Coach feedback saved.");
        }
        if (form.id === "ciWeight")
          return this.save("weekly", { weight: Number(data.weight), expectedWeight:this.week.weight ?? null }, "Weight saved.");
        if (form.id === "ciWeekly") {
          for (const key of ["diet", "water", "exercise", "energy", "sleep", "support", "satisfaction"]) {
            if (data[key]==="") delete data[key];
            else data[key] = Number(data[key]);
          }
          const weight = this.root.querySelector("#ciWeight [name=weight]");
          if ((weight.value || weight.validity.badInput) && !weight.reportValidity()) return;
          // An untouched field may be stale if a coach or the client weighed in elsewhere.
          if (weight.value && weight.valueAsNumber !== Number(weight.defaultValue)) {
            data.weight = weight.valueAsNumber;
            data.expectedWeight = this.week.weight ?? null;
          }
          return this.save("weekly", data, data.weight ? "Weight and weekly feedback saved." : "Weekly feedback saved.");
        }
        if (this.manage && form.id === "ciProfile") {
          data.expectedCoachId = this.client.profile.coachId;
          for (const key of ["startWeight", "targetWeight"]) data[key] = data[key] ? Number(data[key]) : null;
          return this.save("profile", data, "Coaching profile saved.");
        }
        if (this.manage && form.id === "ciConsent") {
          const consent = data.consent === "on";
          if (!consent && this.client.profile.consent && !confirm("Withdraw consent and revoke both the check-in and weekly form links?")) return;
          return this.save("profile", { consent }, "Consent saved.");
        }
      });
    }
  }

  if (portal) {
    async function start() {
      active?.close("");
      const token = location.hash.slice(1);
      history.replaceState(null, "", location.pathname);
      const form = active = new Checkin(portal, token);
      if (!token) return form.close("Open the private link provided by your coach.");
      try {
        const data = await form.request("");
        if (active !== form) return;
        if (data.role !== "client" || data.clients?.length !== 1)
          return form.close("This check-in link is unavailable. Ask your coach for a new link.");
        form.id = data.clients[0].id;
        form.setData(data);
        form.render();
      } catch (error) {
        form.close(error.message || "Please reopen your original link.");
      }
    }
    addEventListener("pagehide", () => active?.close("Reopen your private link to continue."));
    addEventListener("hashchange", start);
    start();
  } else {
    window.closeCheckin = () => active?.close();
    window.openCheckin = (clientId, tab, date, snapshot, slot) => {
      active?.close();
      const dialog = document.createElement("dialog");
      dialog.id = "checkinDialog";
      dialog.className = "ci";
      dialog.setAttribute("aria-labelledby", "ciName");
      const form = active = new Checkin(dialog);
      form.id = clientId;
      form.tab = tab==="weekly" && ["weight","review"].includes(slot) ? slot : tab;
      if (slots.includes(slot)) form.feedbackSlot = form.slot = slot;
      dialog.onclose = () => form.close();
      dialog.oncancel = (event) => { if (form.busy || !form.canLeave()) event.preventDefault(); };
      document.body.append(dialog);
      form.run(async () => {
        try {
          if (!snapshot || (date && snapshot.date !== date))
            snapshot = await form.request(date ? "?date=" + encodeURIComponent(date) : "");
          if (active !== form) return;
          form.setData(snapshot);
          form.render();
          dialog.showModal();
          if (!form.hold && form.tab==="weight") dialog.querySelector("#ciWeight [name=weight]").select();
          if (!form.hold && slot==="startWeight" && form.manage) dialog.querySelector("#ciProfile [name=startWeight]").select();
        } catch (error) {
          form.close();
          showToast(error.message);
        }
      });
    };
  }
})();
