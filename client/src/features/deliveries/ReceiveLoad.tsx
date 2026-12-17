import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Camera, X } from "lucide-react";
import { DateInput, NumberInput, RecordDrawer } from "@/components/ks/Controls";
import { Field } from "@/components/ks/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errMsg } from "@/lib/format";
import { useRefData, type RouterOutputs } from "@/lib/ref";
import { trpc } from "@/lib/trpc";
import {
  receiptSummary,
  receivedStatus,
  shortFromCount,
} from "@shared/receiving";
import { shrinkPhoto } from "../daily/aiDraft";

type Load = RouterOutputs["deliveries"]["list"][number];

async function sha256Base64(base64: string) {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const hash = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(hash), b =>
    b.toString(16).padStart(2, "0")
  ).join("");
}

/**
 * Receiving a load at the gate, on a phone: count pieces off the truck, record shorts and damage,
 * photograph the ticket, and open a Delivery Issue for the fabricator in the same step.
 */
export function ReceiveLoad({
  projectId,
  load,
  onClose,
  onReceived,
}: {
  projectId: number;
  load: Load;
  onClose: () => void;
  onReceived: (r: {
    summary: string;
    issue: { id: number; label: string } | null;
  }) => void;
}) {
  const { today } = useRefData();
  const expected = load.pieces;
  const [receivedDate, setReceivedDate] = useState<string | null>(today);
  const [counted, setCounted] = useState(expected);
  const [short, setShort] = useState(0);
  const [shortTouched, setShortTouched] = useState(false);
  const [damaged, setDamaged] = useState(0);
  const [ticketNumber, setTicketNumber] = useState(load.ticketNumber ?? "");
  const [pieceMarks, setPieceMarks] = useState("");
  const [notes, setNotes] = useState("");
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  const [openIssue, setOpenIssue] = useState(true);
  const [sending, setSending] = useState(false);
  useEffect(
    () => () => {
      if (photo) URL.revokeObjectURL(photo.url);
    },
    [photo]
  );
  // Short follows the count until the foreman types a different number.
  useEffect(() => {
    if (!shortTouched) setShort(shortFromCount(expected, counted));
  }, [counted, expected, shortTouched]);
  const count = {
    piecesExpected: expected,
    piecesCounted: counted,
    piecesShort: short,
    piecesDamaged: damaged,
  };
  const status = receivedStatus(count);
  const problem = status !== "received";
  const receive = trpc.deliveries.receive.useMutation();
  const submit = async () => {
    if (!receivedDate) return toast.error("Enter the date received.");
    if (damaged > counted)
      return toast.error("Damaged pieces cannot be more than pieces counted.");
    setSending(true);
    try {
      let ticketPhoto;
      if (photo) {
        const small = await shrinkPhoto(photo.file);
        ticketPhoto = {
          fileName: photo.file.name.replace(/\.[^.]*$/, "") + ".jpg",
          mimeType: small.mimeType,
          base64: small.base64,
          sha256: await sha256Base64(small.base64),
        };
      }
      const r = await receive.mutateAsync({
        id: load.id,
        projectId,
        receivedDate,
        piecesCounted: counted,
        piecesShort: short,
        piecesDamaged: damaged,
        ticketNumber: ticketNumber.trim() || null,
        pieceMarks: pieceMarks.trim() || null,
        notes: notes.trim() || null,
        ticketPhoto,
        openIssue,
      });
      onReceived(r);
    } catch (error) {
      toast.error(errMsg(error));
    } finally {
      setSending(false);
    }
  };
  return (
    <RecordDrawer
      open
      onOpenChange={open => !open && onClose()}
      eyebrow="Receive load"
      title={`Load ${load.loadNumber}`}
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          <Button onClick={() => void submit()} disabled={sending}>
            {sending
              ? "Receiving…"
              : problem
                ? "Receive with exceptions"
                : "Receive load"}
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <p className="text-xs text-muted-foreground">
          {load.sequence ? `${load.sequence.name} · ` : ""}
          {load.fabricatorName ?? "Fabricator not set"} · Ticket says{" "}
          <strong>{expected}</strong> pieces
          {load.tons ? `, ${load.tons} t` : ""}.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Pieces counted off the truck">
            <NumberInput
              min={0}
              step={1}
              value={counted}
              onChange={v => setCounted(Math.max(0, Math.round(v ?? 0)))}
            />
          </Field>
          <Field label="Short">
            <NumberInput
              min={0}
              step={1}
              value={short}
              onChange={v => {
                setShortTouched(true);
                setShort(Math.max(0, Math.round(v ?? 0)));
              }}
            />
          </Field>
          <Field label="Damaged">
            <NumberInput
              min={0}
              step={1}
              value={damaged}
              onChange={v => setDamaged(Math.max(0, Math.round(v ?? 0)))}
            />
          </Field>
        </div>
        <p
          role="status"
          className={`border px-3 py-2 text-xs ${problem ? "border-[color-mix(in_srgb,var(--ks-red)_35%,var(--ks-rule))] bg-[var(--ks-red-soft)]" : "border-[var(--ks-rule)] bg-[var(--ks-bone)]"}`}
        >
          {receiptSummary(count)}.{" "}
          {problem
            ? `The load will show as ${status === "damaged" ? "Damaged" : "Received Short"}.`
            : "The load will show as Received."}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Date received">
            <DateInput value={receivedDate} onChange={setReceivedDate} />
          </Field>
          <Field label="Delivery ticket #">
            <Input
              value={ticketNumber}
              maxLength={64}
              onChange={e => setTicketNumber(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Ticket photo">
          <div className="flex flex-wrap items-center gap-2">
            {photo ? (
              <div className="relative">
                <img
                  src={photo.url}
                  alt="Delivery ticket"
                  className="h-24 w-32 border border-[var(--ks-rule)] object-cover"
                />
                <Button
                  size="icon"
                  variant="secondary"
                  className="absolute top-1 right-1 size-9"
                  aria-label="Remove ticket photo"
                  onClick={() => setPhoto(null)}
                >
                  <X className="size-4" />
                </Button>
              </div>
            ) : (
              <>
                <Button asChild size="sm" variant="outline">
                  <label htmlFor="ticket-photo" className="cursor-pointer">
                    <Camera className="size-4" />
                    Photograph ticket
                  </label>
                </Button>
                <input
                  id="ticket-photo"
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={e => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file)
                      setPhoto({ file, url: URL.createObjectURL(file) });
                  }}
                />
              </>
            )}
          </div>
        </Field>
        {problem && (
          <>
            <Field label="Piece marks short or damaged">
              <Input
                value={pieceMarks}
                maxLength={500}
                placeholder="B12, B14, C3"
                onChange={e => setPieceMarks(e.target.value)}
              />
            </Field>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1 size-4"
                checked={openIssue}
                onChange={e => setOpenIssue(e.target.checked)}
              />
              <span>
                Open a Delivery Issue for the fabricator with this count
              </span>
            </label>
          </>
        )}
        <Field label="Notes">
          <Textarea
            rows={3}
            value={notes}
            maxLength={5000}
            placeholder="Where it was set down, who signed, what was damaged"
            onChange={e => setNotes(e.target.value)}
          />
        </Field>
      </div>
    </RecordDrawer>
  );
}
