"use client";
import { useEffect, useState } from "react";
import { Check, Smartphone } from "lucide-react";

type PromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
const KEY = "2a-portal-home-screen-done";

/**
 * Top of the client portal: how to put the page on the phone's home screen so it opens like an app.
 * "Done" hides it for good on this phone (saved in the browser); it never shows once opened from the home screen.
 */
export function HomeScreenHint() {
  const [show, setShow] = useState(false);
  const [prompt, setPrompt] = useState<PromptEvent | null>(null);
  const [ios, setIos] = useState(false);
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    let done = false;
    try { done = localStorage.getItem(KEY) === "1"; } catch { /* private mode: show it */ }
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
    setShow(!standalone && !done);
    const h = (e: Event) => { e.preventDefault(); setPrompt(e as PromptEvent); };
    window.addEventListener("beforeinstallprompt", h);
    return () => window.removeEventListener("beforeinstallprompt", h);
  }, []);
  const done = () => { try { localStorage.setItem(KEY, "1"); } catch { /* ignore */ } setShow(false); };
  if (!show) return null;
  return (
    <div className="mx-auto max-w-5xl px-4 pt-4 print:hidden">
      <section className="rounded-2xl border border-[#f5b400]/40 bg-[#fffaf0] p-4 text-sm text-[#071a33]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-2 font-semibold"><Smartphone className="h-4 w-4 text-[#c99400]" />Keep your project one tap away</p>
            <p className="mt-1 text-neutral-700">Add this page to your phone&apos;s home screen and it opens like an app – your quote, programme, photos and payments, without searching for the link.</p>
            {prompt ? (
              <button type="button" onClick={async () => { await prompt.prompt(); const r = await prompt.userChoice.catch(() => null); setPrompt(null); if (r?.outcome === "accepted") done(); }}
                className="mt-3 rounded-full bg-[#071a33] px-4 py-2 text-xs font-semibold text-white">Add to home screen</button>
            ) : (
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-neutral-700">
                {ios ? <>
                  <li>Open this page in <strong>Safari</strong> (or Chrome on iPhone).</li>
                  <li>Tap the <strong>Share</strong> button (the square with an arrow pointing up).</li>
                  <li>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li>
                </> : <>
                  <li>Open this page in <strong>Google Chrome</strong>.</li>
                  <li>Tap the <strong>⋮</strong> menu at the top right.</li>
                  <li>Tap <strong>Add to Home screen</strong> (or <strong>Install app</strong>), then <strong>Add</strong>.</li>
                </>}
              </ol>
            )}
          </div>
          <button type="button" onClick={done} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#071a33]/20 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-[#071a33]/5">
            <Check className="h-3.5 w-3.5" />Done – hide this</button>
        </div>
      </section>
    </div>
  );
}
