import { Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { errMsg } from "@/lib/format";
import {
  canInstall,
  currentSubscription,
  installApp,
  isAppleMobile,
  isInstalled,
  onInstallChange,
  pushSupported,
  subscribeDevice,
  unsubscribeDevice,
} from "@/lib/push";
import { trpc } from "@/lib/trpc";
import { BellRing, Download } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

/** Whether this device is subscribed, and the actions to change that. Shared by Settings and the phone prompt. */
export function useDeviceAlerts() {
  const status = trpc.push.status.useQuery(undefined, { staleTime: 60_000 });
  const subscribe = trpc.push.subscribe.useMutation();
  const unsubscribe = trpc.push.unsubscribe.useMutation();
  const test = trpc.push.test.useMutation();
  const utils = trpc.useUtils();
  const [on, setOn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const installable = useSyncExternalStore(onInstallChange, canInstall);
  useEffect(() => {
    if (!pushSupported()) return setOn(false);
    void currentSubscription().then(s => setOn(!!s));
  }, []);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
      await utils.push.status.invalidate();
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setBusy(false);
    }
  };
  return {
    available: !!status.data?.available,
    supported: pushSupported(),
    // iPhone and iPad: notifications work only from the Home Screen app.
    needsInstall: isAppleMobile() && !isInstalled(),
    installable,
    on,
    busy,
    devices: status.data?.devices ?? 0,
    turnOn: () =>
      run(async () => {
        const key = status.data?.publicKey;
        if (!key) throw new Error("Notifications are not available yet.");
        await subscribe.mutateAsync(await subscribeDevice(key));
        setOn(true);
        toast.success("Notifications are on for this device.");
      }),
    turnOff: () =>
      run(async () => {
        const endpoint = await unsubscribeDevice();
        if (endpoint) await unsubscribe.mutateAsync({ endpoint });
        setOn(false);
        toast.success("Notifications are off for this device.");
      }),
    sendTest: () =>
      run(async () => {
        const { sent } = await test.mutateAsync();
        if (sent)
          toast.success("Test sent. It should arrive in a few seconds.");
        else
          toast.error(
            "No device accepted the test. Turn notifications off and on again."
          );
      }),
    install: () => void installApp(),
  };
}

const APPLE_STEPS =
  "On iPhone or iPad: open this site in Safari, tap Share, then Add to Home Screen. Open SteelBuild Pro from the Home Screen and turn notifications on there.";

/** Settings panel: install the app and switch notifications on for this phone or computer. */
export function DeviceAlerts() {
  const d = useDeviceAlerts();
  if (!d.available) return null;
  return (
    <Panel title="This device" bodyClassName="p-4 space-y-3">
      <p className="text-sm text-muted-foreground">
        Get a notification on this phone or computer for everything that shows
        under the bell: assignments, approvals, mentions and returned reports.
        Each device is switched on separately.
      </p>
      {d.needsInstall ? (
        <p className="text-sm">{APPLE_STEPS}</p>
      ) : !d.supported ? (
        <p className="text-sm">
          This browser cannot show notifications. Try Chrome, Edge, Firefox or
          Safari.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {d.on ? (
            <>
              <Button variant="outline" disabled={d.busy} onClick={d.turnOff}>
                Turn off on this device
              </Button>
              <Button variant="outline" disabled={d.busy} onClick={d.sendTest}>
                Send a test
              </Button>
            </>
          ) : (
            <Button disabled={d.busy || d.on === null} onClick={d.turnOn}>
              <BellRing className="size-4" />
              Turn on notifications
            </Button>
          )}
          <span className="text-sm text-muted-foreground">
            {d.on ? "On for this device." : "Off for this device."}
            {d.devices > 0 &&
              ` ${d.devices} ${d.devices === 1 ? "device" : "devices"} in total.`}
          </span>
        </div>
      )}
      {d.installable && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--ks-rule)] pt-3">
          <Button variant="outline" onClick={d.install}>
            <Download className="size-4" />
            Install the app
          </Button>
          <span className="text-sm text-muted-foreground">
            Adds SteelBuild Pro to this device's home screen. It opens full
            screen, like any other app.
          </span>
        </div>
      )}
    </Panel>
  );
}

const DISMISSED = "sbp.deviceAlerts.dismissed";

/** One-time nudge on a phone's My Work page; gone once notifications are on or it is dismissed. */
export function DeviceAlertsPrompt() {
  const d = useDeviceAlerts();
  const [hidden, setHidden] = useState(() => {
    try {
      return window.localStorage.getItem(DISMISSED) === "1";
    } catch {
      return true;
    }
  });
  if (hidden || !d.available || d.on !== false) return null;
  if (!d.needsInstall && !d.supported) return null;
  const dismiss = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(DISMISSED, "1");
    } catch {
      /* private browsing: it will simply show again */
    }
  };
  return (
    <section
      aria-label="Notifications on this phone"
      className="rounded-[10px] border border-[var(--ks-rule)] bg-[var(--ks-accent-soft)] p-3 md:hidden"
    >
      <div className="text-[15px] font-semibold">
        Get assignments and approvals on this phone
      </div>
      <p className="mt-1 text-sm">
        {d.needsInstall
          ? APPLE_STEPS
          : "Turn on notifications so you do not have to keep checking the app."}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {!d.needsInstall && (
          <Button disabled={d.busy} onClick={d.turnOn}>
            <BellRing className="size-4" />
            Turn on
          </Button>
        )}
        {d.installable && (
          <Button variant="outline" onClick={d.install}>
            <Download className="size-4" />
            Install the app
          </Button>
        )}
        <Button variant="ghost" onClick={dismiss}>
          Not now
        </Button>
      </div>
    </section>
  );
}
