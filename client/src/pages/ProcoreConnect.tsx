import { EmptyState, Loading } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { takeReturn } from "@/features/procore/ProcoreConnection";
import { errMsg } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";

/** Procore sends the browser back here after sign-in. The code is used once and taken out of the address bar. */
export default function ProcoreConnect() {
  const [, navigate] = useLocation();
  const utils = trpc.useUtils();
  const finish = trpc.procore.finish.useMutation();
  const started = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const query = new URLSearchParams(window.location.search);
    const code = query.get("code"),
      state = query.get("state");
    window.history.replaceState(null, "", window.location.pathname);
    if (!code || !state)
      return setProblem(
        "Procore sign-in was cancelled or did not finish. Nothing was connected."
      );
    finish
      .mutateAsync({ code, state })
      .then(async r => {
        await utils.procore.invalidate();
        toast.success(
          `Connected to Procore${r.login ? ` as ${r.login}` : ""}.`
        );
        navigate(takeReturn(), { replace: true });
      })
      .catch(error => setProblem(errMsg(error)));
  }, [finish, navigate, utils]);
  if (!problem) return <Loading />;
  return (
    <EmptyState
      title="Procore was not connected"
      body={problem}
      action={
        <Button onClick={() => navigate(takeReturn(), { replace: true })}>
          Back
        </Button>
      }
    />
  );
}
