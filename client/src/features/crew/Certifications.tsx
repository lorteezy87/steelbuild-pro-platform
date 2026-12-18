import { t } from "@/lib/i18n";
import { useState } from "react";
import { toast } from "sonner";
import { BadgeCheck, Plus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CardTable } from "@/components/ks/CardTable";
import {
  RecordDrawer,
  SimpleSelect,
  UserSelect,
} from "@/components/ks/Controls";
import { EmptyState, ErrorState, Loading, Panel } from "@/components/ks/Layout";
import { Pill } from "@/components/ks/Status";
import { confirmAction } from "@/components/ks/confirmAction";
import { errMsg, fmtDate } from "@/lib/format";
import { trpc } from "@/lib/trpc";
import {
  CERT_EXPIRING_DAYS,
  CERT_KINDS,
  type CertInput,
  type CertKind,
  type CertStatus,
} from "@shared/safety";

const STATUS: Record<
  CertStatus,
  { label: string; tone: "red" | "amber" | "green" | "gray" }
> = {
  expired: { label: "Expired", tone: "red" },
  expiring: { label: "Expiring", tone: "amber" },
  current: { label: "Current", tone: "green" },
  no_expiry: { label: "No expiry", tone: "gray" },
};

type Editing = Partial<CertInput> & { userId?: number };

/**
 * Page pattern: List / Index. Every crew member's cards with their expiry, worst first; add or edit in a
 * slide-over. Expired cards also show when the person signs in to a JHA or toolbox talk.
 */
export function Certifications() {
  const utils = trpc.useUtils();
  const q = trpc.safety.certs.list.useQuery();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | "attention">("all");
  const [editing, setEditing] = useState<Editing | null>(null);
  const done = () => {
    void utils.safety.certs.list.invalidate();
    void utils.safety.certs.expiring.invalidate();
    void utils.field.today.invalidate();
  };
  const save = trpc.safety.certs.save.useMutation({
    onSuccess: () => {
      done();
      setEditing(null);
      toast.success(t("Saved."));
    },
    onError: e => toast.error(errMsg(e)),
  });
  const remove = trpc.safety.certs.remove.useMutation({
    onSuccess: () => {
      done();
      setEditing(null);
    },
    onError: e => toast.error(errMsg(e)),
  });
  const needle = search.trim().toLowerCase();
  const rank: Record<CertStatus, number> = {
    expired: 0,
    expiring: 1,
    current: 2,
    no_expiry: 3,
  };
  const rows = (q.data?.certs ?? [])
    .filter(
      c =>
        (status === "all" ||
          c.status === "expired" ||
          c.status === "expiring") &&
        (!needle ||
          `${c.userName} ${c.label} ${c.number}`.toLowerCase().includes(needle))
    )
    .sort(
      (a, b) =>
        rank[a.status] - rank[b.status] ||
        (a.expiresOn ?? "9999").localeCompare(b.expiresOn ?? "9999") ||
        a.userName.localeCompare(b.userName)
    );
  const canEdit = q.data?.canEdit ?? false;
  const e = editing;
  return (
    <div className="space-y-4 p-5">
      <Panel
        title={t("Certifications")}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative flex items-center">
              <Search
                aria-hidden
                className="absolute left-2 size-4 text-[var(--ks-muted)]"
              />
              <span className="sr-only sm:not-sr-only sm:mr-2 sm:text-[13px]">
                {t("Search")}
              </span>
              <Input
                className="h-9 w-48 pl-8 sm:pl-2"
                value={search}
                onChange={ev => setSearch(ev.target.value)}
              />
            </label>
            <div className="w-52">
              <SimpleSelect
                value={status}
                onChange={v => setStatus(v ?? "all")}
                options={{
                  all: t("All cards"),
                  attention: t("Expired or due in {n} days", {
                    n: CERT_EXPIRING_DAYS,
                  }),
                }}
              />
            </div>
            {canEdit && (
              <Button size="sm" onClick={() => setEditing({ kind: "osha10" })}>
                <Plus className="size-4" />
                {t("Add card")}
              </Button>
            )}
          </div>
        }
      >
        {q.isLoading ? (
          <Loading />
        ) : q.error ? (
          <ErrorState error={q.error} />
        ) : !rows.length ? (
          <EmptyState
            icon={<BadgeCheck className="size-6" />}
            title={
              q.data?.certs.length
                ? t("Nothing matches.")
                : t("No certifications recorded.")
            }
            body={
              q.data?.certs.length
                ? t("Clear the search or show all cards.")
                : t(
                    "Add each hand's OSHA, rigging, signal, fall protection and operator cards with their expiry dates."
                  )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <CardTable>
              <thead>
                <tr>
                  <th>{t("Person")}</th>
                  <th>{t("Certification")}</th>
                  <th>{t("Card number")}</th>
                  <th>{t("Expires")}</th>
                  <th>{t("Status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(c => (
                  <tr
                    key={c.id}
                    className={canEdit ? "cursor-pointer" : undefined}
                    onClick={() =>
                      canEdit &&
                      setEditing({
                        id: c.id,
                        userId: c.userId,
                        kind: c.kind as CertKind,
                        name: c.name,
                        number: c.number,
                        issuer: c.issuer,
                        issuedOn: c.issuedOn,
                        expiresOn: c.expiresOn,
                      })
                    }
                  >
                    <td>
                      {canEdit ? (
                        <button className="font-medium text-[var(--ks-accent-ink)]">
                          {c.userName}
                        </button>
                      ) : (
                        c.userName
                      )}
                    </td>
                    <td>{t(c.label)}</td>
                    <td className="num">{c.number || "—"}</td>
                    <td className="num">
                      {c.expiresOn ? fmtDate(c.expiresOn) : "—"}
                      {c.daysLeft != null && c.status !== "current" && (
                        <span className="ml-1 text-[12px] text-[var(--ks-muted)]">
                          {c.daysLeft < 0
                            ? `· ${-c.daysLeft} days ago`
                            : `· in ${c.daysLeft} days`}
                        </span>
                      )}
                    </td>
                    <td>
                      <Pill tone={STATUS[c.status].tone}>
                        {t(STATUS[c.status].label)}
                      </Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </CardTable>
          </div>
        )}
      </Panel>
      {e && (
        <RecordDrawer
          open
          onOpenChange={o => !o && setEditing(null)}
          eyebrow={t("Certification")}
          title={e.id ? t("Edit card") : t("Add card")}
          footer={
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={!e.userId || !e.kind || save.isPending}
                onClick={() =>
                  save.mutate({
                    id: e.id,
                    userId: e.userId!,
                    kind: e.kind as CertKind,
                    name: e.name ?? "",
                    number: e.number ?? "",
                    issuer: e.issuer ?? "",
                    issuedOn: e.issuedOn ?? null,
                    expiresOn: e.expiresOn ?? null,
                  })
                }
              >
                {t("Save card")}
              </Button>
              <Button variant="outline" onClick={() => setEditing(null)}>
                {t("Cancel")}
              </Button>
              {e.id && (
                <Button
                  variant="ghost"
                  className="ml-auto text-[var(--ks-red)]"
                  onClick={async () => {
                    if (
                      await confirmAction({
                        title: t("Delete this card?"),
                        body: t("The record of this certification is removed."),
                        confirmLabel: t("Delete card"),
                      })
                    )
                      remove.mutate({ id: e.id! });
                  }}
                >
                  {t("Delete")}
                </Button>
              )}
            </div>
          }
        >
          <div className="space-y-4">
            <label className="block space-y-1">
              <span className="label-caps block">{t("Person")}</span>
              <UserSelect
                value={e.userId ?? null}
                onChange={v => setEditing({ ...e, userId: v ?? undefined })}
                allowNone={false}
                includePassive
              />
            </label>
            <label className="block space-y-1">
              <span className="label-caps block">{t("Certification")}</span>
              <SimpleSelect
                value={e.kind ?? null}
                onChange={v => setEditing({ ...e, kind: v ?? undefined })}
                options={CERT_KINDS.map(k => ({
                  value: k.key,
                  label: t(k.label),
                }))}
              />
            </label>
            {(
              [
                [
                  "name",
                  e.kind === "other" ? t("Name") : t("Detail"),
                  e.kind === "other"
                    ? undefined
                    : t("(optional) crane type, weld process"),
                ],
                ["number", t("Card number"), t("(optional)")],
                ["issuer", t("Issued by"), t("(optional)")],
              ] as const
            ).map(([k, label, hint]) => (
              <label key={k} className="block space-y-1">
                <span className="label-caps block">
                  {label}
                  {hint && (
                    <span className="ml-1 normal-case text-[var(--ks-muted)]">
                      {hint}
                    </span>
                  )}
                </span>
                <Input
                  value={e[k] ?? ""}
                  onChange={ev => setEditing({ ...e, [k]: ev.target.value })}
                />
              </label>
            ))}
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ["issuedOn", t("Issued")],
                  ["expiresOn", t("Expires")],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="block space-y-1">
                  <span className="label-caps block">
                    {label}
                    <span className="ml-1 normal-case text-[var(--ks-muted)]">
                      (optional)
                    </span>
                  </span>
                  <Input
                    type="date"
                    className="num"
                    value={e[k] ?? ""}
                    onChange={ev =>
                      setEditing({ ...e, [k]: ev.target.value || null })
                    }
                  />
                </label>
              ))}
            </div>
          </div>
        </RecordDrawer>
      )}
    </div>
  );
}
