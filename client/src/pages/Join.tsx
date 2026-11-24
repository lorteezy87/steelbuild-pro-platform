import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Wordmark } from "@/components/ks/Status";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";

export default function Join() {
  const [token, setToken] = useState(
    () => new URLSearchParams(window.location.hash.slice(1)).get("token") || ""
  );
  const [error, setError] = useState("");
  const claimed =
    new URLSearchParams(window.location.search).get("claimed") === "1";
  useEffect(() => {
    const takeToken = () => {
      if (!window.location.hash) return;
      setToken(
        new URLSearchParams(window.location.hash.slice(1)).get("token") || ""
      );
      setError("");
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      );
    };
    takeToken();
    window.addEventListener("hashchange", takeToken);
    return () => window.removeEventListener("hashchange", takeToken);
  }, []);
  const begin = trpc.onboarding.beginJoin.useMutation();
  const accept = async () => {
    setError("");
    try {
      await begin.mutateAsync({ token });
      startLogin();
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Unable to use this invitation. Please request a new link."
      );
    }
  };
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[var(--ks-bone)] p-6">
      <div className="w-full max-w-lg space-y-6">
        <div className="w-fit rounded-lg bg-[var(--ks-graphite)] p-5">
          <Wordmark size="md" />
        </div>
        <section className="ks-panel space-y-4 p-6">
          <h1 className="text-2xl font-semibold">
            {claimed
              ? "Your access request is ready"
              : "Join your company workspace"}
          </h1>
          {claimed ? (
            <>
              <p>
                Your company administrator needs to confirm your identity before
                you can access the job. Contact them to finish approval.
              </p>
              <p className="text-sm text-muted-foreground">
                Once they approve your access, sign in again.
              </p>
              <Button
                onClick={() => {
                  try {
                    startLogin();
                  } catch (e) {
                    setError(
                      e instanceof Error ? e.message : "Sign-in is unavailable"
                    );
                  }
                }}
              >
                Sign in after approval
              </Button>
            </>
          ) : token ? (
            <>
              <p>
                Sign in with your own account to request access. Your
                administrator will confirm your identity and assigned job before
                access is granted.
              </p>
              <Button disabled={begin.isPending} onClick={() => void accept()}>
                {begin.isPending
                  ? "Checking invitation…"
                  : "Continue with invitation"}
              </Button>
            </>
          ) : (
            <>
              <p>
                This invitation link is missing its access code. Open the
                complete link your company administrator shared, or ask them for
                a new invitation.
              </p>
              <a href="/" className="inline-block text-sm underline">
                Return to sign in
              </a>
            </>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
