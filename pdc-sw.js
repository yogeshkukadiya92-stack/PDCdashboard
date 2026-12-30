// No fetch interception or caching of protected content.
self.addEventListener("push", event => {
  const { message, staff } = event.data.json();
  event.waitUntil(self.registration.showNotification("PDC reminder", {
    body: message, tag: "pdc-checkin", data: {staff},
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({type:"window", includeUncontrolled:true});
    const staff = event.notification.data?.staff;
    const page = windows.find(w => new URL(w.url).pathname === (staff ? "/" : "/checkin.html"));
    if (page) return page.focus();
    // A private client link is never persisted or included in a notification.
    if (staff) return self.clients.openWindow("/#view-monitor");
  })());
});
