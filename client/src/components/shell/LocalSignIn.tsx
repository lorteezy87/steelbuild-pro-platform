import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";

export function LocalSignIn() {
  const [setup, setSetup] = useState<boolean | null>(null);
  const [hosted, setHosted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch("/api/local/status")
      .then(r => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then(r => {
        setSetup(r.setup);
        setHosted(!!r.setupTokenRequired);
      })
      .catch(() =>
        setError("Cannot reach the database. Restart the app and try again.")
      );
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const response = await fetch("/api/local/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Sign-in failed");
      window.location.assign("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }
  const inputClass =
    "mt-1 w-full rounded-md border border-[var(--ks-line)] bg-white px-3 py-2 text-sm text-[var(--ks-ink)]";
  return (
    <form onSubmit={submit} className="ks-panel p-8">
      <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.015em]">
        {setup ? "Set up SteelBuild Pro" : "Sign in to SteelBuild Pro"}
      </h2>
      <p className="mt-2 text-sm text-[var(--ks-muted)]">
        {setup
          ? hosted
            ? "Create the administrator account. Enter the setup code from your hosting settings."
            : "Create your local administrator account. Your jobs and files stay on this computer."
          : hosted
            ? "Use your account to access your jobs."
            : "Use your local account to access your jobs."}
      </p>
      {setup && hosted && (
        <label className="mt-5 block text-sm">
          Setup code
          <input
            className={inputClass}
            name="setupToken"
            type="password"
            autoComplete="off"
            required
          />
        </label>
      )}
      {setup && (
        <label className="mt-5 block text-sm">
          Your name
          <input
            className={inputClass}
            name="name"
            autoComplete="name"
            maxLength={200}
            required
          />
        </label>
      )}
      <label className="mt-5 block text-sm">
        Email
        <input
          className={inputClass}
          name="email"
          type="email"
          autoComplete="username"
          maxLength={320}
          required
        />
      </label>
      <label className="mt-4 block text-sm">
        Password
        <input
          className={inputClass}
          name="password"
          type="password"
          autoComplete={setup ? "new-password" : "current-password"}
          minLength={12}
          maxLength={256}
          required
        />
      </label>
      {setup && (
        <p className="mt-1 text-xs text-[var(--ks-muted)]">
          Use at least 12 characters.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-4 text-sm text-red-700">
          {error}
        </p>
      )}
      <Button className="mt-6 h-11 w-full" disabled={busy || setup === null}>
        {busy
          ? "Signing in…"
          : setup
            ? hosted
              ? "Create administrator"
              : "Create local account"
            : "Sign in"}
      </Button>
    </form>
  );
}
