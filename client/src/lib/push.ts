/**
 * This device's side of push notifications and "install as an app". The service worker is the same one
 * Field offline uses (built as /field-sw.js); registering it downloads nothing extra.
 */
export const pushSupported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

/** iPhone and iPad allow notifications only for an app added to the Home Screen. */
export const isAppleMobile = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export const isInstalled = () =>
  window.matchMedia?.("(display-mode: standalone)").matches ||
  (navigator as unknown as { standalone?: boolean }).standalone === true;

let registration: Promise<ServiceWorkerRegistration | null> | null = null;
/** Register the app's service worker once. Production builds only: development has no worker file. */
export function appWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator))
    return Promise.resolve(null);
  registration ??= navigator.serviceWorker
    .register("/field-sw.js", { scope: "/" })
    .then(() => navigator.serviceWorker.ready)
    .catch(() => {
      registration = null;
      return null;
    });
  return registration;
}

/** The public key as the bytes the browser's subscribe call needs. */
export function keyBytes(base64Url: string) {
  const padded = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(padded);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export type DeviceSubscription = {
  endpoint: string;
  keys: { p256dh: string; auth: string };
};

export async function currentSubscription() {
  const worker = await appWorker();
  return (await worker?.pushManager.getSubscription()) ?? null;
}

/** Ask permission and subscribe this device. Throws a message fit to show the person. */
export async function subscribeDevice(
  publicKey: string
): Promise<DeviceSubscription> {
  const worker = await appWorker();
  if (!worker)
    throw new Error("Notifications are not available in this browser.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted")
    throw new Error(
      "Notifications are blocked for this site. Allow them in your browser or phone settings, then try again."
    );
  const existing = await worker.pushManager.getSubscription();
  // A subscription made with an older key cannot receive messages signed with the current one.
  if (existing) await existing.unsubscribe().catch(() => undefined);
  const made = await worker.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: keyBytes(publicKey),
  });
  const json = made.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth)
    throw new Error("This browser did not return a usable subscription.");
  return {
    endpoint: json.endpoint,
    keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
  };
}

export async function unsubscribeDevice() {
  const existing = await currentSubscription();
  if (!existing) return null;
  const endpoint = existing.endpoint;
  await existing.unsubscribe().catch(() => undefined);
  return endpoint;
}

type InstallEvent = Event & { prompt: () => Promise<void> };
let installEvent: InstallEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", event => {
    // Keep the browser's own install prompt for our button instead of its automatic banner.
    event.preventDefault();
    installEvent = event as InstallEvent;
    listeners.forEach(fn => fn());
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    listeners.forEach(fn => fn());
  });
}
export const canInstall = () => !!installEvent;
export function onInstallChange(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}
export async function installApp() {
  const event = installEvent;
  if (!event) return;
  installEvent = null;
  await event.prompt();
  listeners.forEach(fn => fn());
}
