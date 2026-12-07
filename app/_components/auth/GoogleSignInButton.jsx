"use client";

import { useState } from "react";
import { FcGoogle } from "react-icons/fc";
import { Button } from "@/components/ui/button";
import { createBrowserSupabase } from "@/_lib/supabase-browser";

const DEFAULT_NEXT = "/searchMovies";

export default function GoogleSignInButton({ next }) {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState(null);

  async function handleClick() {
    setError(null);
    setIsPending(true);
    const callback = new URL("/auth/callback", window.location.origin);
    callback.searchParams.set("next", next || DEFAULT_NEXT);

    const { error: signInError } =
      await createBrowserSupabase().auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: callback.toString() },
      });
    if (signInError) {
      setIsPending(false);
      setError(signInError.message);
    }
  }

  return (
    <div>
      <Button
        type="button"
        variant="outline"
        onClick={handleClick}
        disabled={isPending}
        className="w-full h-11 text-sm font-medium"
      >
        <FcGoogle className="text-xl shrink-0" aria-hidden />
        {isPending ? "Redirecting…" : "Continue with Google"}
      </Button>

      {error && (
        <p role="alert" className="mt-2 text-center text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
