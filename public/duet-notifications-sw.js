// The notifications package's service worker: shows a push while the site is
// closed or in the background, and opens the site when it's tapped.
// Registered by custom/Notifications.tsx, its Firebase settings in its address.

// A tap first (before Firebase's own handler, which would take it): bring the
// site forward and tell it, or open it, saying which notification.
self.addEventListener("notificationclick", (event) => {
  const sent = event.notification?.data?.FCM_MSG;
  if (!sent) return;
  event.stopImmediatePropagation();
  event.notification.close();
  const message = { notification: sent.notification ?? {}, data: sent.data ?? {} };
  // The site is where this worker is: "/", or "/<repo>/" on GitHub Pages.
  const site = new URL("./", self.location.href);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => client.url.startsWith(site.href));
      if (open) {
        await open.focus();
        open.postMessage({ type: "duet-notification", message });
        return;
      }
      await self.clients.openWindow(site.href + "?duet-notification=" + encodeURIComponent(JSON.stringify(message)));
    })(),
  );
});

importScripts(
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js",
);

const config = Object.fromEntries(new URL(self.location.href).searchParams);
if (config.apiKey && config.projectId && config.messagingSenderId && config.appId) {
  firebase.initializeApp({
    apiKey: config.apiKey,
    projectId: config.projectId,
    messagingSenderId: config.messagingSenderId,
    appId: config.appId,
  });
  // Firebase shows a message with a notification (title, body) itself.
  firebase.messaging();
}
