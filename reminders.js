(() => {
  window.mountReminders = async (root, { token } = {}) => {
    if (!root) return;
    if (!window.isSecureContext || !navigator.serviceWorker || !window.PushManager || !window.Notification) {
      root.textContent = "Browser alerts are unavailable here. Reminders appear on this page.";
      return;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ghost-button";
    const status = document.createElement("small");
    status.setAttribute("role","status");
    const update = async (action, subscription) => {
      const res = await fetch("/api/reminders/device", {
        method:"POST", credentials:token?"omit":"same-origin",
        headers: {"Content-Type":"application/json", ...(token?{Authorization:"Bearer "+token}:{})},
        body:JSON.stringify({action,subscription}),
      });
      const r = await res.json();
      if (!res.ok) throw Error(r.error);
      return r;
    };
    try {
      const reg = await navigator.serviceWorker.getRegistration("/");
      let sub = await reg?.pushManager.getSubscription();
      const prefs = await update("status",sub);
      const render = () => {
        button.textContent = prefs.enabled ? "Turn off reminders" : "Enable browser reminders";
        status.textContent = prefs.failed ? " Push delivery failed. Check this page for updates." :
          prefs.enabled ? " Reminders are on for this account and browser." :
          " Optional. Only one PDC account can receive reminders per browser profile.";
      };
      button.onclick = async () => {
        button.disabled = true;
        try {
          if (prefs.enabled) {
            await update("off", sub);
            await sub.unsubscribe();
            sub = null;
          } else {
            if (await Notification.requestPermission() !== "granted") throw Error("Allow notifications in your browser settings first.");
            await navigator.serviceWorker.register("/pdc-sw.js");
            const ready = await navigator.serviceWorker.ready;
            sub = await ready.pushManager.getSubscription() || await ready.pushManager.subscribe({
              userVisibleOnly:true,applicationServerKey:prefs.publicKey,
            });
            await update("on", sub);
          }
          prefs.enabled = !prefs.enabled;
          prefs.failed = false;
          render();
        } catch (err) { status.textContent = " " + err.message; }
        finally { button.disabled = false; }
      };
      render();
      root.replaceChildren(button,status);
    } catch { root.textContent = "Browser reminders are unavailable. Check this page for updates."; }
  };
})();
