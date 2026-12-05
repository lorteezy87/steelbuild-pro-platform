import { EmptyState, Loading } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { takeReturn, type ProviderKey } from "@/features/connect/Connections";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";

const KNOWN: Record<string, ProviderKey> = {
  microsoft: "microsoft",
  google: "google",
};

/** An outside service sends the browser back here after sign-in. The code is used once and taken out of the address bar. */
export default function Connect({ params }: { params: { provider?: string } }) {
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const finish = trpc.connect.finish.useMutation();
  const started = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const provider = KNOWN[params.provider ?? ""];
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const query = new URLSearchParams(window.location.search);
    const code = query.get("code"),
      state = query.get("state");
    window.history.replaceState(null, "", window.location.pathname);
    if (!provider) return setProblem("This sign-in link is not valid.");
    if (!code || !state)
      return setProblem(
        "The sign-in was cancelled or did not finish. Nothing was connected."
      );
    finish
      .mutateAsync({ provider, code, state })
      .then(async r => {
        await Promise.all([
          utils.connect.invalidate(),
          utils.microsoft.invalidate(),
          utils.google.invalidate(),
        ]);
        toast.success(
          `Connected to ${r.label}${r.account ? ` as ${r.account}` : ""}.`
        );
        navigate(takeReturn(), { replace: true });
      })
      .catch(error => setProblem(errMsg(error)));
  }, [finish, navigate, provider, utils]);
  if (!problem) return <Loading />;
  return (
    <EmptyState
      title="The account was not connected"
      body={problem}
      action={
        <Button onClick={() => navigate(takeReturn(), { replace: true })}>
          Go back
        </Button>
      }
    />
  );
}
