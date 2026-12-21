"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { FcGoogle } from "react-icons/fc";
import { Button } from "@/components/ui/button";

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
const DEFAULT_NEXT = "/searchMovies";

async function createNoncePair() {
  const nonce = crypto.randomUUID();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(nonce)
  );
  const hashedNonce = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return { nonce, hashedNonce };
}

export default function GoogleSignInButton({ next }) {
  const router = useRouter();
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);
  const wrapperRef = useRef(null);
  const gsiOverlayRef = useRef(null);
  const [scriptReady, setScriptReady] = useState(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState(null);

  const gsiReady =
    mounted && (scriptReady || Boolean(window.google?.accounts?.id));

  useEffect(() => {
    if (!gsiReady || !gsiOverlayRef.current) return;
    if (!CLIENT_ID) {
      setError("Google sign-in is not configured.");
      return;
    }

    let cancelled = false;

    (async () => {
      const { nonce, hashedNonce } = await createNoncePair();
      if (cancelled || !gsiOverlayRef.current || !window.google?.accounts?.id) {
        return;
      }

      window.google.accounts.id.initialize({
        client_id: CLIENT_ID,
        nonce: hashedNonce,
        use_fedcm_for_prompt: true,
        callback: async ({ credential }) => {
          setError(null);
          setIsPending(true);
          try {
            const res = await fetch("/api/auth/google", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ credential, nonce }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              setIsPending(false);
              setError(data.error || "Google sign-in failed.");
              return;
            }
            router.push(next || DEFAULT_NEXT);
            router.refresh();
          } catch {
            setIsPending(false);
            setError("Google sign-in failed. Please try again.");
          }
        },
      });

      const width = Math.min(
        Math.max(wrapperRef.current?.offsetWidth || 380, 200),
        400
      );
      gsiOverlayRef.current.innerHTML = "";
      window.google.accounts.id.renderButton(gsiOverlayRef.current, {
        type: "standard",
        theme: "outline",
        size: "large",
        width,
        text: "continue_with",
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [gsiReady, next, router]);

  const overlayActive = gsiReady && !isPending && Boolean(CLIENT_ID);

  return (
    <div>
      <Script
        src="https://accounts.google.com/gsi/client"
        strategy="afterInteractive"
        onReady={() => setScriptReady(true)}
      />

      <div
        ref={wrapperRef}
        className="group relative w-full h-11 overflow-hidden rounded-md"
      >
        <Button
          type="button"
          variant="outline"
          tabIndex={overlayActive ? -1 : 0}
          aria-hidden={overlayActive ? "true" : undefined}
          disabled={!overlayActive}
          className="w-full h-11 text-sm font-medium pointer-events-none group-hover:bg-muted group-hover:text-foreground dark:group-hover:bg-input/50"
        >
          <FcGoogle className="text-xl shrink-0" aria-hidden />
          {isPending ? "Signing in…" : "Continue with Google"}
        </Button>

        {/* Transparent overlay of Google's real GSI iframe so user clicks
            land directly on it without synthetic click forwarding. */}
        <div
          ref={gsiOverlayRef}
          className={`absolute inset-0 z-10 flex items-center justify-center overflow-hidden opacity-[0.001] scale-y-110 ${
            overlayActive ? "cursor-pointer" : "pointer-events-none"
          }`}
        />
      </div>

      {isPending && !error && (
        <p className="mt-2 text-center text-xs text-muted-foreground">
          Signing in…
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-center text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
