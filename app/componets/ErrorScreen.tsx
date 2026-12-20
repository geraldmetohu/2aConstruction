"use client";
import { useEffect, useState } from "react";
import { BRAND } from "@/app/lib/brand";

/** After the website is updated, a page left open can try to load code that no longer exists ("reading 'call'", "Loading chunk…").
 *  Reloading once fixes it, so we do that quietly instead of showing an error. */
const isStaleCode = (m: string) => /reading 'call'|ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(m);

/** The friendly "something went wrong" screen. It tells us about the error (once) and lets the visitor retry.
 *  With checkSignIn (the dashboard), it first checks whether the sign-in has simply ended and offers "Sign in again" instead. */
export function ErrorScreen({ error, reset, homeHref = "/", checkSignIn = false }: { error: Error & { digest?: string }; reset: () => void; homeHref?: string; checkSignIn?: boolean }) {
  const [state, setState] = useState<"checking" | "signin" | "error">(checkSignIn ? "checking" : "error");
  useEffect(() => {
    let gone = false;
    (async () => {
      const message = error.message || "Unknown error";
      if (isStaleCode(message)) {
        let tried = false;
        try { tried = sessionStorage.getItem("2a-reloaded") === location.pathname; sessionStorage.setItem("2a-reloaded", location.pathname); } catch { /* storage off */ }
        if (!tried) { location.reload(); return; }
      }
      if (checkSignIn) {
        try {
          const r = await fetch("/api/auth/status", { cache: "no-store" });
          const s = await r.json() as { signedIn: boolean; admin: boolean };
          if (!s.signedIn || !s.admin) { if (!gone) setState("signin"); return; }
        } catch { /* offline – show the normal screen */ }
      }
      if (gone) return;
      setState("error");
      fetch("/api/errors", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
        body: JSON.stringify({ message, stack: error.stack?.slice(0, 8000), path: location.pathname, digest: error.digest }) }).catch(() => {});
    })();
    return () => { gone = true; };
  }, [error, checkSignIn]);
  if (state === "checking") return <div className="mx-auto my-16 max-w-lg p-8 text-center text-sm text-neutral-500">Loading…</div>;
  if (state === "signin") {
    const next = typeof location !== "undefined" ? location.pathname + location.search : homeHref;
    return (
      <div role="alert" className="mx-auto my-16 max-w-lg rounded-2xl border bg-white p-8 text-center shadow-sm">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-600">{BRAND}</p>
        <h1 className="mt-2 text-2xl font-black text-neutral-950">Please sign in again</h1>
        <p className="mt-2 text-sm text-neutral-600">Your sign-in has ended, so this page couldn&apos;t open. Nothing has been lost – sign in and you&apos;ll come straight back here.</p>
        <div className="mt-6 flex justify-center"><a href={`/login?next=${encodeURIComponent(next)}`} className="rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-bold text-white">Sign in again</a></div>
      </div>
    );
  }
  return (
    <div role="alert" className="mx-auto my-16 max-w-lg rounded-2xl border bg-white p-8 text-center shadow-sm">
      <p className="text-xs font-bold uppercase tracking-[0.2em] text-amber-600">{BRAND}</p>
      <h1 className="mt-2 text-2xl font-black text-neutral-950">Something went wrong</h1>
      <p className="mt-2 text-sm text-neutral-600">Sorry – that page didn&apos;t load properly. We&apos;ve been told about it automatically. Please try again; if it keeps happening, call or email us.</p>
      <div className="mt-6 flex justify-center gap-3">
        <button onClick={reset} className="rounded-full bg-neutral-950 px-5 py-2.5 text-sm font-bold text-white">Try again</button>
        <a href={homeHref} className="rounded-full border px-5 py-2.5 text-sm font-bold">Go back</a>
      </div>
      {error.digest && <p className="mt-4 text-[11px] text-neutral-400">Reference {error.digest}</p>}
    </div>
  );
}
