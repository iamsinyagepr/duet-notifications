// Notifications on the website: Firebase Cloud Messaging's web push, set up
// with the project's own Firebase project (its settings, in Packages).
//
// enable asks the visitor's permission (a browser asks only when they tap
// something), gets this browser's push token and registers it with the
// tenant API (POST /me/device-tokens), which pushes order updates to it.
// The service worker (public/duet-notifications-sw.js) shows them while the
// site is closed or in the background; with the site open, the browser
// shows nothing and the message trigger tells the page instead. A tap opens
// the site (or brings it forward), and the opened trigger tells the page.
import { getApps, initializeApp } from "firebase/app";
import { deleteToken, getMessaging, getToken, isSupported, onMessage, type MessagePayload, type Messaging } from "firebase/messaging";

/** What Duet gives a package's trigger and action (the runtime's PackageContext). */
interface Context {
  settings: Record<string, string>;
  signedIn: boolean;
  request<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
  notice(message: string): void;
}
type Event = Record<string, unknown>;

const APP = "duet-notifications";
// Both under the site's base path: "/", or "/<repo>/" on GitHub Pages.
const BASE = import.meta.env.BASE_URL ?? "/";
const WORKER = BASE + "duet-notifications-sw.js";
// Firebase's own scope for its push worker: nothing else of the site's is under it.
const SCOPE = BASE + "firebase-cloud-messaging-push-scope";
const KEPT = "duet.notifications.token";
// A tap that opened the site: ?duet-notification={…} (the service worker's).
const OPENED = "duet-notification";
// Registered again once a visit (the trigger starts on each page its layout is drawn on).
let refreshed = false;

const NEEDED: [string, string][] = [
  ["apiKey", "API key"],
  ["projectId", "Project ID"],
  ["messagingSenderId", "Sender ID"],
  ["webAppId", "Web app ID"],
  ["vapidKey", "Web push key"],
];

function settingsOf(context: Context) {
  const s = context.settings ?? {};
  const missing = NEEDED.filter(([key]) => !s[key]?.trim()).map(([, label]) => label);
  if (missing.length) throw new Error(`Notifications aren't set up for the website yet: add ${missing.join(", ")} in Packages.`);
  return s;
}

async function messaging(context: Context): Promise<Messaging> {
  if (typeof window === "undefined" || !(await isSupported().catch(() => false)))
    throw new Error("This browser can't show notifications from websites.");
  const s = settingsOf(context);
  const app =
    getApps().find((candidate) => candidate.name === APP) ??
    initializeApp({ apiKey: s.apiKey, projectId: s.projectId, messagingSenderId: s.messagingSenderId, appId: s.webAppId }, APP);
  return getMessaging(app);
}

/** The service worker, given the Firebase settings in its address (it has no other way to know them). */
function worker(s: Record<string, string>) {
  const config = new URLSearchParams({ apiKey: s.apiKey, projectId: s.projectId, messagingSenderId: s.messagingSenderId, appId: s.webAppId });
  return navigator.serviceWorker.register(WORKER + "?" + config.toString(), { scope: SCOPE });
}

/** This browser's push token, registered with the tenant API as the visitor's. */
async function register(context: Context, m: Messaging): Promise<string> {
  const s = settingsOf(context);
  const token = await getToken(m, { vapidKey: s.vapidKey, serviceWorkerRegistration: await worker(s) });
  if (!token) throw new Error("The browser gave no push token.");
  await context.request("POST", "/me/device-tokens", { token, platform: "web" });
  localStorage.setItem(KEPT, token);
  return token;
}

function permission(): string {
  return typeof window !== "undefined" && "Notification" in window ? Notification.permission : "unsupported";
}

/** A message as event: its title and body, the order it's about, and all its data. */
function eventOf(payload: { notification?: { title?: string; body?: string }; data?: Record<string, string> }): Event {
  const data = payload.data ?? {};
  return {
    title: payload.notification?.title ?? data.title ?? "",
    body: payload.notification?.body ?? data.body ?? "",
    orderId: data.order_id ?? "",
    data,
  };
}

export const triggers = {
  /** A notification arrived with the page open (the browser shows nothing then). */
  async message(fire: (event: Event) => void, _params: Record<string, unknown>, context: Context) {
    let m: Messaging;
    try {
      m = await messaging(context);
    } catch (problem) {
      console.warn("Duet notifications:", problem instanceof Error ? problem.message : problem);
      return;
    }
    // Turned on before: registered again (a token can change, and the visitor may have signed in since).
    if (!refreshed && permission() === "granted" && localStorage.getItem(KEPT)) {
      refreshed = true;
      register(context, m).catch(() => {});
    }
    return onMessage(m, (payload: MessagePayload) => fire(eventOf(payload)));
  },

  /** A notification was tapped: the site opened from it, or came forward. */
  opened(fire: (event: Event) => void) {
    if (typeof window === "undefined") return;
    // Opened from it: the address says which, once.
    const url = new URL(window.location.href);
    const given = url.searchParams.get(OPENED);
    if (given) {
      url.searchParams.delete(OPENED);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      try {
        fire(eventOf(JSON.parse(given)));
      } catch {
        /* not one of ours */
      }
    }
    // Already open: the service worker says so.
    const listen = (event: MessageEvent) => {
      if (event.data?.type === OPENED) fire(eventOf(event.data.message ?? {}));
    };
    navigator.serviceWorker?.addEventListener("message", listen);
    return () => navigator.serviceWorker?.removeEventListener("message", listen);
  },
};

export const actions = {
  /** Asks permission, then registers this browser for the visitor's order updates. */
  async enable(_params: Record<string, unknown>, context: Context) {
    if (permission() === "unsupported") throw new Error("This browser can't show notifications from websites.");
    settingsOf(context);
    const answer = await Notification.requestPermission();
    if (answer === "denied") throw new Error("Notifications are blocked for this site: allow them in the browser's site settings.");
    if (answer !== "granted") throw new Error("Notifications weren't turned on.");
    await register(context, await messaging(context));
    return { permission: answer };
  },

  /** Stops them here: unregistered with the tenant API, and the token dropped. */
  async disable(_params: Record<string, unknown>, context: Context) {
    const token = localStorage.getItem(KEPT);
    localStorage.removeItem(KEPT);
    if (!token) return {};
    // Signing out must not fail on this.
    await context.request("DELETE", "/me/device-tokens", { token }).catch(() => {});
    try {
      await deleteToken(await messaging(context));
    } catch {
      /* gone already */
    }
    return {};
  },

  /** Whether they're on: the permission, and whether this browser is registered. */
  async status() {
    const answer = permission();
    return { permission: answer, enabled: answer === "granted" && !!localStorage.getItem(KEPT) };
  },
};
