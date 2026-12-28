"use client";

import { useEffect, useState, useTransition } from "react";
import { removePushSubscription, savePushSubscription, sendTestPush } from "@/app/actions/push";

function keyBytes(base64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iphone/i.test(ua)) return "iPhone";
  if (/ipad/i.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1)) return "iPad";
  if (/android/i.test(ua)) return "Android phone";
  if (/windows/i.test(ua)) return "Windows computer";
  if (/mac os/i.test(ua)) return "Mac";
  return "Browser";
}

type State = "loading" | "unsupported" | "ios-home" | "blocked" | "off" | "on";

/**
 * Turns phone notifications on or off for this device. Works on Android in the
 * browser or the installed app, and on iPhone once Termly is on the Home Screen.
 */
export function PushCard({ publicKey, compact = false }: { publicKey: string | null; compact?: boolean }) {
  const [state, setState] = useState<State>("loading");
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [busy, start] = useTransition();

  useEffect(() => {
    (async () => {
      const ua = navigator.userAgent;
      const ios = /iphone|ipad|ipod/i.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
      const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone;
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        setState(ios && !standalone ? "ios-home" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") { setState("blocked"); return; }
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      setState(sub && Notification.permission === "granted" ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  if (!publicKey || state === "loading" || (compact && state !== "off" && state !== "ios-home")) return null;

  const turnOn = () => start(async () => {
    setMsg({});
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") { setState(permission === "denied" ? "blocked" : "off"); return; }
      const reg = (await navigator.serviceWorker.getRegistration()) ?? (await navigator.serviceWorker.register("/sw.js", { scope: "/" }));
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription())
        ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const r = await savePushSubscription({ ...sub.toJSON(), device: deviceName() });
      setMsg(r);
      if (r.ok) setState("on");
    } catch {
      setMsg({ error: "This phone did not allow notifications. Try again, or check the phone's settings for Termly." });
    }
  });

  const turnOff = () => start(async () => {
    setMsg({});
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) { await removePushSubscription(sub.endpoint); await sub.unsubscribe(); }
    setState("off");
    setMsg({ ok: "Notifications are off for this phone." });
  });

  const test = () => start(async () => setMsg(await sendTestPush()));

  return (
    <div className="no-print mb-5 rounded-lg border border-rule bg-soft p-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span aria-hidden className="grid h-11 w-11 place-items-center rounded-xl bg-teal text-xl text-white">🔔</span>
        <div className="min-w-56 flex-1">
          <b>{state === "on" ? "Notifications are on for this phone" : "Get notifications on this phone"}</b>
          <span className="block text-muted">
            {state === "ios-home" && <>On iPhone, first add Termly to your Home Screen (Safari → Share → <b>Add to Home Screen</b>), open it from the new icon, then turn notifications on here.</>}
            {state === "unsupported" && "This browser cannot show notifications. On Android use Chrome; on iPhone add Termly to the Home Screen."}
            {state === "blocked" && "Notifications are blocked for Termly on this phone. Allow them in the phone's settings (or the browser's site settings), then come back."}
            {state === "off" && "Absences, payments, report cards, announcements and things waiting for you, straight to your phone. Free."}
            {state === "on" && "You will be told about absences, payments, report cards, announcements and things waiting for you."}
          </span>
        </div>
        {state === "off" && <button type="button" className="btn btn-sm" disabled={busy} onClick={turnOn}>{busy ? "Turning on…" : "Turn on notifications"}</button>}
        {state === "on" && <>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={test}>Send a test</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={turnOff}>Turn off</button>
        </>}
      </div>
      {msg.ok && <p role="status" className="mt-2 text-teal">{msg.ok}</p>}
      {msg.error && <p role="alert" className="mt-2 text-red">{msg.error}</p>}
    </div>
  );
}
