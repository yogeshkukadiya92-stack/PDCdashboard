(() => {
  const main = document.querySelector("main");
  const endpoint = "/api/monitor/weekly-form";
  const ratingLabels = {
    satisfaction: ["Very dissatisfied", "Dissatisfied", "Neutral", "Satisfied", "Very satisfied"],
    support: ["Poor", "Fair", "Good", "Very good", "Excellent"],
  };
  const dateFormat = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "UTC",
  });
  let active;

  function closeForm() {
    active?.controller.abort();
    active = null;
    main.replaceChildren();
  }

  function message(title, description, retry) {
    closeForm();
    const section = document.createElement("section");
    section.className = "result";
    const heading = document.createElement("h1");
    heading.textContent = title;
    heading.tabIndex = -1;
    const body = document.createElement("p");
    body.textContent = description;
    section.append(heading, body);
    if (retry) {
      const button = document.createElement("button");
      button.textContent = "Try again";
      button.onclick = retry;
      section.append(button);
    }
    main.append(section);
    heading.focus();
  }

  const unavailable = () => message("Link unavailable", "Reopen your original private link or ask your coach for a new one.");
  const completed = () => message("Feedback already received", "Your team has this week’s feedback. Contact your coach if you need to make a correction.");

  async function request(session, payload) {
    const response = await fetch(endpoint, {
      method: payload ? "POST" : "GET",
      headers: {
        Authorization: "Bearer " + session.token,
        ...(payload ? { "Content-Type": "application/json" } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: session.controller.signal,
      credentials: "omit",
      redirect: "error",
      cache: "no-store",
    });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error);
      error.status = response.status;
      throw error;
    }
    return result;
  }

  function makeRatings(form) {
    for (const group of form.querySelectorAll("[data-rating]")) {
      const key = group.dataset.rating;
      const scale = group.querySelector(".scale");
      ratingLabels[key].forEach((meaning, index) => {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "radio";
        input.required = true;
        input.name = key;
        input.value = String(index + 1);
        input.setAttribute("aria-label", input.value + " · " + meaning);
        const number = document.createElement("span");
        number.textContent = input.value;
        label.append(input, number);
        scale.append(label);
      });
    }
    for (const select of form.querySelectorAll("select")) {
      select.add(new Option("Choose a rating", ""));
      ratingLabels.support.forEach((meaning, index) => select.add(new Option((index + 1) + " · " + meaning, index + 1)));
    }
  }

  function render(session, { name, weekStart }) {
    const fragment = document.querySelector("#survey").content.cloneNode(true);
    const form = fragment.querySelector("form");
    const submit = form.querySelector("button[type=submit]");
    const error = form.querySelector("#error");
    const start = new Date(weekStart + "T00:00:00Z");
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    form.querySelector("#clientName").textContent = name;
    form.querySelector("#weekDates").textContent = dateFormat.formatRange(start, end);
    form.querySelector("#previewNotice").hidden = !session.preview;
    submit.disabled = session.preview;
    makeRatings(form);
    // Browser validation must be able to focus an invalid field after the section was closed.
    form.addEventListener("invalid", event => {
      const section = event.target.closest("details");
      if (section) section.open = true;
    }, true);
    form.onsubmit = async event => {
      event.preventDefault();
      if (session.preview || session !== active || submit.disabled) return;
      const payload = { weekStart };
      for (const [key, value] of new FormData(form)) {
        if (value.trim()) payload[key] = ["review", "comments"].includes(key) ? value.trim() : Number(value);
      }
      error.hidden = true;
      submit.disabled = true;
      submit.textContent = "Submitting…";
      form.setAttribute("aria-busy", "true");
      form.inert = true;
      try {
        const result = await request(session, payload);
        if (session !== active) return;
        if (!result.ok) throw new Error();
        message("Thank you!", "Your weight and weekly feedback have been sent to your coaching team.");
      } catch (err) {
        if (session !== active) return;
        if (err.status === 401 || err.status === 403) return unavailable();
        if (err.status === 409) {
          // The original tab may have stayed open past Sunday, or another device already submitted.
          const current = await request(session).catch(() => null);
          if (session !== active) return;
          if (current?.completed) return completed();
          if (current && current.weekStart !== weekStart) {
            return message("A new week has started", "Reopen your private link to fill in this week’s form.");
          }
        }
        form.inert = false;
        form.removeAttribute("aria-busy");
        submit.disabled = false;
        submit.textContent = "Submit feedback";
        error.textContent = err.status === 400 && err.message ? err.message :
          "We couldn’t confirm your submission. Check your connection and try again.";
        error.hidden = false;
        error.focus();
      }
    };
    main.replaceChildren(fragment);
  }

  async function start(token = location.hash.slice(1)) {
    const preview = token === "preview";
    if (!preview) history.replaceState(null, "", location.pathname);
    closeForm();
    const session = active = { token, preview, controller: new AbortController() };
    if (preview) {
      const now = new Date(Date.now() + 330 * 60000);
      now.setUTCDate(now.getUTCDate() - ((now.getUTCDay() + 6) % 7));
      return render(session, { name: "Sample client", weekStart: now.toISOString().slice(0, 10) });
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return unavailable();
    const loading = document.createElement("p");
    loading.setAttribute("role", "status");
    loading.textContent = "Opening your weekly form…";
    main.append(loading);
    try {
      const data = await request(session);
      if (session !== active) return;
      if (data.completed) return completed();
      render(session, data);
    } catch (err) {
      if (session !== active) return;
      if (err.status === 401 || err.status === 403) return unavailable();
      message("Unable to open the form", "Check your connection and try again.", () => start(token));
    }
  }

  // A link opened again in the same tab can change just the fragment.
  addEventListener("hashchange", () => start());
  addEventListener("pagehide", closeForm);
  addEventListener("pageshow", event => {
    if (event.persisted) start();
  });
  start();
})();
