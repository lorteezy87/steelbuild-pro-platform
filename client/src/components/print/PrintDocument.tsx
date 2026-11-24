import { Button } from "@/components/ui/button";
import { fmtDateTime } from "@/lib/format";
import { useRefData } from "@/lib/ref";
import { applyTheme } from "@/lib/theme";
import { trpc } from "@/lib/trpc";
import { cn } from "@/lib/utils";
import { ArrowLeft, Printer } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Shared print/PDF shell used by every printable document (daily reports, logs,
 * look-ahead, dashboards, reports). Renders outside the app shell at /print/*.
 *
 * - Screen: a letter-size sheet on a grey desk with a toolbar (Back, Print / PDF).
 * - Print: only the sheet prints; page size/margins and "Page x of y" come from
 *   the @page rules in index.css. Landscape uses the named `landscape` page.
 * - The letterhead comes from Admin → Company profile (company.profile).
 * - Always prints in light colors, even when the user has the dark theme on.
 *
 * Content helpers (CSS in index.css): `ks-print-table`, `ks-print-section`,
 * `ks-print-avoid-break`, `ks-print-muted`.
 */
export type PrintMeta = { label: string; value: ReactNode; wide?: boolean };

const DEFAULT_LOGO = "/brand/steelbuild-pro-badge-480.webp";

function useForceLightTheme() {
  useEffect(() => {
    const root = document.documentElement;
    const wasDark = root.classList.contains("dark");
    if (wasDark) applyTheme("light");
    return () => {
      if (wasDark) applyTheme("dark");
    };
  }, []);
}

export function PrintDocument({
  title,
  docNumber,
  subtitle,
  meta = [],
  orientation = "portrait",
  ready = true,
  children,
  className,
}: {
  /** Document type/title, e.g. "Daily Field Report". */
  title: string;
  /** Number/identifier shown top-right, e.g. "RFI-014" or a date. */
  docNumber?: string;
  /** Second line under the title, e.g. job code and name. */
  subtitle?: ReactNode;
  /** Title-block cells under the letterhead. */
  meta?: PrintMeta[];
  orientation?: "portrait" | "landscape";
  /** False while data loads; `?autoprint=1` waits for ready before opening the dialog. */
  ready?: boolean;
  children: ReactNode;
  className?: string;
}) {
  useForceLightTheme();
  const company = trpc.company.profile.useQuery(undefined, {
    staleTime: 300_000,
  });
  const { ref } = useRefData();
  const printed = useRef(false);
  const c = company.data;
  const sheetRef = useRef<HTMLElement>(null);
  const [assetsReady, setAssetsReady] = useState(false);

  useEffect(() => {
    const prev = document.title;
    document.title = [docNumber, title, c?.name].filter(Boolean).join(" — ");
    return () => {
      document.title = prev;
    };
  }, [title, docNumber, c?.name]);

  useEffect(() => {
    setAssetsReady(false);
    if (!ready || !company.data || company.error) return;
    let cancelled = false;
    const images = Array.from(sheetRef.current?.querySelectorAll("img") ?? []);
    const waiting = images.map(img =>
      img.complete
        ? Promise.resolve()
        : new Promise<void>(resolve => {
            img.addEventListener("load", () => resolve(), { once: true });
            img.addEventListener("error", () => resolve(), { once: true });
          })
    );
    void Promise.all([
      ...waiting,
      document.fonts?.ready ?? Promise.resolve(),
    ]).then(() => {
      if (!cancelled) setAssetsReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [ready, company.data, company.error, children]);

  useEffect(() => {
    if (!ready || !assetsReady || !company.data || printed.current) return;
    if (new URLSearchParams(window.location.search).get("autoprint") !== "1")
      return;
    const t = window.setTimeout(() => {
      printed.current = true;
      window.print();
    }, 150);
    return () => window.clearTimeout(t);
  }, [ready, assetsReady, company.data]);

  const goBack = () => {
    if (window.history.length > 1) window.history.back();
    else window.location.assign("/");
  };

  const contact = [c?.address, c?.phone, c?.email, c?.website]
    .filter(Boolean)
    .join("  ·  ");

  return (
    <div
      className={cn(
        "ks-print-root min-h-dvh bg-neutral-300 text-neutral-900 print:bg-white",
        orientation === "landscape" && "ks-print-landscape"
      )}
    >
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-neutral-300 bg-white px-3 py-2 print:hidden">
        <Button variant="outline" size="sm" onClick={goBack}>
          <ArrowLeft className="size-4" /> Back
        </Button>
        <div className="min-w-0 flex-1 truncate text-sm font-semibold">
          {[docNumber, title].filter(Boolean).join(" · ")}
        </div>
        <span className="hidden text-xs text-neutral-600 md:inline">
          Choose “Save as PDF” in the print dialog for a PDF copy.
        </span>
        <Button
          size="sm"
          onClick={() => window.print()}
          disabled={!ready || !assetsReady || !!company.error}
        >
          <Printer className="size-4" /> Print / PDF
        </Button>
      </div>
      {company.error && (
        <div
          role="alert"
          className="bg-red-50 p-3 text-sm text-red-900 print:hidden"
        >
          Company letterhead could not be loaded.{" "}
          <button className="underline" onClick={() => void company.refetch()}>
            Retry
          </button>
        </div>
      )}
      <div className="overflow-x-auto print:overflow-visible">
        <article
          ref={sheetRef}
          className={cn(
            "ks-print-sheet mx-auto my-6 bg-white p-[0.5in] shadow-lg print:m-0 print:p-0 print:shadow-none",
            orientation === "landscape" ? "w-[11in]" : "w-[8.5in]",
            className
          )}
        >
          <header className="flex items-start gap-4 border-b-2 border-neutral-900 pb-3">
            <img
              src={c?.logoUrl || DEFAULT_LOGO}
              alt="Company logo"
              onError={e => {
                if (!e.currentTarget.src.endsWith(DEFAULT_LOGO))
                  e.currentTarget.src = DEFAULT_LOGO;
              }}
              className="h-14 w-auto max-w-[160px] object-contain"
            />
            <div className="min-w-0 flex-1">
              <div className="text-base font-bold leading-tight">
                {c?.name ?? " "}
              </div>
              {contact && (
                <div className="mt-0.5 text-[10px] leading-snug text-neutral-700">
                  {contact}
                </div>
              )}
              {c?.license && (
                <div className="text-[10px] text-neutral-700">
                  License {c.license}
                </div>
              )}
            </div>
            <div className="text-right">
              <div className="text-lg font-bold uppercase leading-tight tracking-wide">
                {title}
              </div>
              {docNumber && (
                <div className="font-mono text-sm font-semibold">
                  {docNumber}
                </div>
              )}
            </div>
          </header>
          {subtitle && (
            <div className="mt-2 text-sm font-semibold">{subtitle}</div>
          )}
          {meta.length > 0 && (
            <dl className="mt-3 grid grid-cols-4 border-l border-t border-neutral-500 text-[11px]">
              {meta.map((m, i) => (
                <div
                  key={i}
                  className={cn(
                    "border-b border-r border-neutral-500 px-2 py-1",
                    m.wide && "col-span-2"
                  )}
                >
                  <dt className="text-[9px] font-semibold uppercase tracking-wider text-neutral-600">
                    {m.label}
                  </dt>
                  <dd className="mt-0.5 font-medium">{m.value ?? "—"}</dd>
                </div>
              ))}
            </dl>
          )}
          <div className="ks-print-body mt-4 text-[11px] leading-relaxed">
            {children}
          </div>
          <footer className="mt-6 flex items-end justify-between gap-4 border-t border-neutral-400 pt-2 text-[9px] text-neutral-600">
            <span>{c?.footerNote}</span>
            <span className="whitespace-nowrap">
              Printed {fmtDateTime(new Date())}
              {ref?.me.name ? ` by ${ref.me.name}` : ""} · SteelBuild Pro
            </span>
          </footer>
        </article>
      </div>
    </div>
  );
}

/** Heading + content block that avoids splitting across pages where possible. */
export function PrintSection({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("ks-print-section", className)}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** Signature lines for sign-off blocks (foreman, PM, GC). */
export function PrintSignatures({ labels }: { labels: string[] }) {
  return (
    <div
      className="ks-print-avoid-break mt-6 grid gap-6"
      style={{
        gridTemplateColumns: `repeat(${Math.min(labels.length, 3)}, 1fr)`,
      }}
    >
      {labels.map(l => (
        <div key={l}>
          <div className="h-8 border-b border-neutral-800" />
          <div className="mt-1 flex justify-between text-[9px] uppercase tracking-wider text-neutral-600">
            <span>{l}</span>
            <span>Date</span>
          </div>
        </div>
      ))}
    </div>
  );
}
