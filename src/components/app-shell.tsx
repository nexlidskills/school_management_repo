"use client";

import { useEffect, useState } from "react";
import { useOffline } from "next/offline";

/** Registers the service worker (production only), so the app can be installed and opens to a "No network" page when offline. */
export function ServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {});
  }, []);
  return null;
}

/** Shown on every page while the network is down. */
export function OfflineBanner() {
  const offline = useOffline();
  if (!offline) return null;
  return (
    <div role="status" className="no-print fixed inset-x-0 bottom-0 z-50 bg-amber px-4 py-3 text-center text-sm font-semibold text-white shadow-lg">
      No network. Keep this page open: what you save will be sent as soon as the network returns.
    </div>
  );
}

type BeforeInstall = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
const HIDE = "termly.install.hidden";

/**
 * Invites people to install Termly on their phone: a button on Android (and
 * desktop Chrome or Edge), steps for iPhone and iPad. Hidden once installed or dismissed.
 */
export function InstallCard() {
  const [prompt, setPrompt] = useState<BeforeInstall | null>(null);
  const [ios, setIos] = useState(false);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone;
    if (standalone || localStorage.getItem(HIDE)) return;
    const ua = navigator.userAgent;
    const isIos = /iphone|ipad|ipod/i.test(ua) || (ua.includes("Macintosh") && navigator.maxTouchPoints > 1);
    // Reading the device can only happen in the browser, after the first render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (isIos) { setIos(true); setShow(true); }
    const onPrompt = (e: Event) => { e.preventDefault(); setPrompt(e as BeforeInstall); setShow(true); };
    const onInstalled = () => setShow(false);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => { window.removeEventListener("beforeinstallprompt", onPrompt); window.removeEventListener("appinstalled", onInstalled); };
  }, []);

  if (!show) return null;
  const hide = () => { localStorage.setItem(HIDE, "1"); setShow(false); };
  return (
    <div className="no-print mb-5 flex flex-wrap items-center gap-3 rounded-lg border border-rule bg-soft p-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/icon-192.png" alt="" className="h-11 w-11 rounded-xl" />
      <div className="min-w-56 flex-1 text-sm">
        <b>Put Termly on your phone</b>
        <span className="block text-muted">
          {ios
            ? <>In Safari, tap the Share button <span aria-hidden>(□↑)</span>, then <b>Add to Home Screen</b>. Termly then opens from its own icon, like an app.</>
            : "Install it once and open it from its own icon, like an app. It takes no space to speak of and updates by itself."}
        </span>
      </div>
      {prompt ? (
        <button type="button" className="btn btn-sm" onClick={async () => {
          await prompt.prompt();
          const r = await prompt.userChoice;
          if (r.outcome === "accepted") setShow(false);
          setPrompt(null);
        }}>Install Termly</button>
      ) : null}
      <button type="button" className="btn btn-ghost btn-sm" onClick={hide}>Not now</button>
    </div>
  );
}
