import { useState } from "react";
import { Download, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Panel } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { fmtDateTime } from "@/lib/format";
import { useRefData } from "@/lib/ref";
export default function DataExport() {
  const { isAdmin } = useRefData();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloadedAt, setDownloadedAt] = useState<Date | null>(null);
  const download = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/admin/export.zip", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok)
        throw new Error(
          (await response.text()) || "Could not prepare the export."
        );
      if (!response.headers.get("Content-Type")?.includes("application/zip"))
        throw new Error(
          "The server did not return a ZIP archive. Refresh and try again."
        );
      const blob = await response.blob();
      const filename =
        response.headers
          .get("Content-Disposition")
          ?.match(/filename="([^"]+)"/)?.[1] ?? "steelbuild-pro-export.zip";
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setDownloadedAt(new Date());
      toast.success("Data export downloaded. Store the archive securely.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Download failed.");
    } finally {
      setBusy(false);
    }
  };
  if (!isAdmin)
    return (
      <EmptyState
        title="Administrator access required"
        body="Only administrators can export organization-wide data."
      />
    );
  return (
    <div className="space-y-5">
      <Panel title="Portable data backup" bodyClassName="space-y-5 p-5">
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-0.5 size-6 shrink-0 text-[var(--ks-accent-ink)]" />
          <div>
            <h2 className="ks-section-title">
              One archive for your business records
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ks-muted)]">
              Download organization-wide jobs, schedules, logs, field reports,
              time and cost data as Excel-friendly CSV files in one ZIP. The
              archive is read from a consistent database snapshot and includes a
              manifest with row counts, generation time and the exporting
              administrator.
            </p>
          </div>
        </div>
        {error && <ErrorState className="m-0" error={{ message: error }} />}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            className="min-h-12"
            disabled={busy}
            onClick={() => void download()}
          >
            <Download className="size-4" />
            {busy ? "Preparing archive…" : "Download ZIP"}
          </Button>
          <span aria-live="polite" className="text-xs text-[var(--ks-muted)]">
            {busy
              ? "This may take a moment. Keep this page open."
              : downloadedAt
                ? `Last downloaded ${fmtDateTime(downloadedAt)}`
                : "Administrator-only · Download is recorded in the activity log"}
          </span>
        </div>
      </Panel>
      <Panel title="What is included" bodyClassName="p-5">
        <ul className="grid list-disc gap-x-8 gap-y-3 pl-5 text-sm sm:grid-cols-2">
          <li>
            Jobs, tasks and sequences, dependencies, assignments and baseline
            summaries
          </li>
          <li>
            Deliveries and daily reports with crew, equipment and progress lines
          </li>
          <li>
            Workflow apps, states, items with flattened field values,
            transitions and comments; bid pipeline
          </li>
          <li>Comments, time entries, expenses and time/expense codes</li>
          <li>Companies, contacts, equipment units and equipment bookings</li>
          <li>Drawing register metadata: sets, sheets and revisions</li>
          <li>
            Report and dashboard definitions, including company dashboard
            templates
          </li>
          <li>
            User directory: ID, name, email, title, phone, access type, role and
            active status
          </li>
        </ul>
      </Panel>
      <Panel
        title="Backup limits and safe handling"
        bodyClassName="space-y-3 p-5 text-sm leading-relaxed"
      >
        <p>
          <strong>
            This is a data archive, not a full-system restore image.
          </strong>{" "}
          PDFs, drawing previews, receipts and other binary attachments are not
          included. Back up those files separately. Baselines contain summaries
          rather than full task snapshots. A restore requires a reviewed data
          import.
        </p>
        <p>
          Password hashes, local credentials, API token hashes, webhook secrets,
          session data and OAuth identifiers are never exported. The archive
          still contains confidential personal and financial information: store
          it securely and only share it with authorized people.
        </p>
        <p className="text-[var(--ks-muted)]">
          CSV files use UTF-8 with an Excel BOM, ISO dates, RFC 4180 quoting and
          spreadsheet-formula protection for string cells. Numeric values remain
          numeric. To protect application resources, exports are limited to 50
          MiB of uncompressed CSV data, 100,000 rows per group and 500,000 rows
          total. Larger organizations should arrange a database-level backup.
        </p>
      </Panel>
    </div>
  );
}
