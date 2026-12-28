/*
 * Termly's service worker. Deliberately small:
 *  - Pages and school data are NEVER stored on the phone (phones are often
 *    shared), so every page comes from the server.
 *  - If the network is down when a page opens, a simple "No network" page is
 *    shown instead of the browser's error.
 *  - The app's own files (/_next/static, icons), which never contain school
 *    data and never change once published, are kept to make the app open faster.
 */
const CACHE = "termly-shell-v2";
const SHELL = ["/offline.html", "/icons/icon-192.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

/** Keeps the cache small: old app files from earlier versions are dropped. */
async function trim() {
  const c = await caches.open(CACHE);
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - 300))) await c.delete(k);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)).then(trim); }
        return res;
      })),
    );
  }
});

// ---------------------------------------------------------------------------
// Phone notifications. The message comes from Termly's server through the
// phone's push service and is shown even when Termly is closed.
// ---------------------------------------------------------------------------
self.addEventListener("push", (event) => {
  let m = {};
  try { m = event.data ? event.data.json() : {}; } catch { m = { body: event.data ? event.data.text() : "" }; }
  const url = typeof m.url === "string" && m.url.startsWith("/") && !m.url.startsWith("//") ? m.url : "/dashboard";
  event.waitUntil(self.registration.showNotification(m.title || "Termly", {
    body: m.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/badge-96.png",
    tag: m.tag || undefined,
    data: { url },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(event.notification.data?.url || "/dashboard", self.location.origin).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of open) {
      if (new URL(c.url).origin === self.location.origin && "focus" in c) {
        await c.focus();
        if ("navigate" in c) await c.navigate(url).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
