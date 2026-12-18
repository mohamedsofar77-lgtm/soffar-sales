/* صفار جروب — إشعارات شاشة القفل */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { title: "صفار جروب", body: e.data ? e.data.text() : "" }; }
  const opt = {
    body: d.body || "", tag: d.tag || "soffar", renotify: true, dir: "rtl", lang: "ar",
    icon: "icon-192.png", badge: "icon-192.png", requireInteraction: !!d.urgent,
    vibrate: d.vib || [200, 100, 200], data: { url: d.url || "./" }
  };
  e.waitUntil(self.registration.showNotification(d.title || "صفار جروب", opt));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || "./", self.registration.scope).href;
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) { if (c.url.startsWith(self.registration.scope)) { await c.focus(); try { c.postMessage({ t: "ntf-open" }); } catch (x) {} return; } }
    await self.clients.openWindow(url);
  })());
});
