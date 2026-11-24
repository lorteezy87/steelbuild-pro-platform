import { useState } from "react";
import { toast } from "sonner";
import {
  PageHeader,
  Panel,
  ErrorState,
  Field,
  Loading,
} from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errMsg, fileToBase64 } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import type { CompanyProfile as Profile } from "@shared/company";
const BADGE = "/brand/steelbuild-pro-badge-480.webp";
export default function CompanyProfile() {
  const q = trpc.company.profile.useQuery();
  const { isAdmin } = useRefData();
  if (!isAdmin)
    return (
      <ErrorState
        error={{ message: "Only administrators can edit company letterhead." }}
      />
    );
  return (
    <>
      <PageHeader
        eyebrow="Administration"
        title="Company profile & letterhead"
        subtitle="Used on daily reports, workflow documents and field huddle print / PDF packages."
      />
      {q.isLoading ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        q.data && <CompanyProfileEditor initial={q.data} />
      )}
    </>
  );
}
function CompanyProfileEditor({ initial }: { initial: Profile }) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const utils = trpc.useUtils();
  const save = trpc.company.saveProfile.useMutation();
  const upload = trpc.company.uploadLogo.useMutation();
  const update = <K extends keyof Profile>(key: K, value: Profile[K]) => {
    setDraft(prev => ({ ...prev, [key]: value }));
    setDirty(true);
  };
  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      if (
        !["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
        /\.svgz?$/i.test(file.name)
      )
        throw new Error("Choose a PNG, JPEG or WebP logo. SVG is not allowed.");
      if (!file.size || file.size > 1024 * 1024)
        throw new Error("Logo must be 1 MB or smaller.");
      const result = await upload.mutateAsync({
        fileName: file.name,
        mimeType: file.type as "image/png" | "image/jpeg" | "image/webp",
        base64: await fileToBase64(file),
      });
      update("logoUrl", result.logoUrl);
      toast.success(
        "Logo uploaded. Save the profile to apply it to printed documents."
      );
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  const saveProfile = async () => {
    setBusy(true);
    try {
      const data = await save.mutateAsync(draft);
      setDraft(data);
      setDirty(false);
      await utils.company.profile.invalidate();
      toast.success("Company letterhead saved.");
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="grid items-start gap-5 p-4 sm:p-5 xl:grid-cols-2">
      <Panel title="Company details" bodyClassName="space-y-4 p-4">
        <fieldset disabled={busy} className="space-y-4">
          <Field label="Company name">
            <Input
              value={draft.name}
              maxLength={200}
              onChange={e => update("name", e.target.value)}
            />
          </Field>
          <Field label="Address">
            <Textarea
              rows={3}
              value={draft.address}
              maxLength={500}
              onChange={e => update("address", e.target.value)}
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                { key: "phone", label: "Phone", max: 64 },
                { key: "email", label: "Email", max: 320 },
                { key: "website", label: "Website", max: 200 },
                { key: "license", label: "License", max: 120 },
              ] as const
            ).map(f => (
              <Field key={f.key} label={f.label}>
                <Input
                  value={draft[f.key]}
                  maxLength={f.max}
                  onChange={e => update(f.key, e.target.value)}
                />
              </Field>
            ))}
          </div>
          <Field label="Footer note">
            <Textarea
              rows={2}
              value={draft.footerNote}
              maxLength={300}
              onChange={e => update("footerNote", e.target.value)}
            />
          </Field>
          <Field label="Letterhead logo">
            <Input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={e => {
                void uploadLogo(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <p className="mt-2 text-xs text-[var(--ks-muted)]">
              PNG, JPEG or WebP · maximum 1 MB · SVG is not allowed.
            </p>
            {draft.logoUrl && (
              <Button
                className="mt-2"
                variant="outline"
                onClick={() => update("logoUrl", "")}
              >
                Remove logo
              </Button>
            )}
          </Field>
        </fieldset>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ks-rule)] pt-3">
          <span className="text-xs text-[var(--ks-muted)]">
            {busy ? "Working…" : dirty ? "Unsaved changes" : "Profile saved"}
          </span>
          <Button
            disabled={busy || !dirty || !draft.name.trim()}
            onClick={() => void saveProfile()}
          >
            Save company profile
          </Button>
        </div>
      </Panel>
      <Panel title="Live letterhead preview" bodyClassName="p-4">
        <div className="min-h-80 border border-neutral-300 bg-white p-4 text-neutral-900 sm:p-6">
          <header className="flex flex-wrap items-start gap-3 border-b-2 border-neutral-900 pb-4">
            <img
              key={draft.logoUrl}
              src={draft.logoUrl || BADGE}
              onError={e => {
                if (!e.currentTarget.src.endsWith(BADGE))
                  e.currentTarget.src = BADGE;
              }}
              alt="Company logo"
              className="h-14 max-w-36 object-contain"
            />
            <div className="min-w-0 flex-1">
              <h2 className="break-words text-base font-bold">
                {draft.name || "Company name"}
              </h2>
              <p className="mt-1 whitespace-pre-wrap text-xs text-neutral-700">
                {[draft.address, draft.phone, draft.email, draft.website]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {draft.license && (
                <p className="mt-1 text-xs">License {draft.license}</p>
              )}
            </div>
          </header>
          <h3 className="mt-4 text-lg font-bold uppercase">
            Daily field report
          </h3>
          <p className="mt-1 text-xs text-neutral-600">
            Document preview · job and field information will appear here.
          </p>
          <div aria-hidden="true" className="mt-5 space-y-3">
            {[0, 1, 2].map(n => (
              <div key={n} className="h-6 border-b border-neutral-200" />
            ))}
          </div>
          <footer className="mt-10 whitespace-pre-wrap break-words border-t border-neutral-300 pt-2 text-xs text-neutral-600">
            {draft.footerNote || "Company footer note"}
          </footer>
        </div>
        <p className="mt-3 text-xs text-[var(--ks-muted)]">
          Without a company logo, the SteelBuild Pro badge is used. Changes
          affect print packages only after saving.
        </p>
      </Panel>
    </div>
  );
}
