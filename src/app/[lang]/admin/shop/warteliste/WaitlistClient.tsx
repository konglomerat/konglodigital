"use client";

import { useState } from "react";

import Badge from "@/components/knglmrt/Badge";
import Button from "@/components/knglmrt/Button";
import type { ShopWaitlistNotifyResponse } from "@/app/api/admin/shop/waitlist/notify/route";

export type WaitlistGroup = {
  productId: string;
  title: string;
  slug: string;
  purchasable: boolean;
  missing: boolean;
  pending: number;
  notified: number;
  /** Anzahl noch wartender Einträge je Variante. */
  variants: Record<string, number>;
  entries: Array<{
    id: string;
    email: string;
    variants: string[];
    createdAt: string;
    notifiedAt: string | null;
  }>;
};

const date = (value: string) =>
  new Intl.DateTimeFormat("de-DE", { dateStyle: "short" }).format(new Date(value));

function GroupCard({ group }: Readonly<{ group: WaitlistGroup }>) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(group.pending);

  const notify = async () => {
    if (!window.confirm(`${pending} Mails „Jetzt erhältlich: ${group.title}“ verschicken?`)) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const response = await fetch("/api/admin/shop/waitlist/notify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productId: group.productId }),
      });
      const payload = (await response.json().catch(() => null)) as ShopWaitlistNotifyResponse | null;
      if (!payload?.ok) {
        setError(payload && !payload.ok ? payload.error : "Das hat nicht geklappt.");
        return;
      }
      setPending((value) => Math.max(0, value - payload.sent));
      setResult(
        `${payload.sent} ${payload.sent === 1 ? "Mail" : "Mails"} verschickt${payload.failed ? `, ${payload.failed} fehlgeschlagen` : ""}.`,
      );
    } catch {
      setError("Keine Verbindung.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-3 knglmrt-border px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="knglmrt-card-title m-0">{group.title}</h2>
          {group.missing ? (
            <Badge tone="neutral">Nicht mehr im CMS</Badge>
          ) : group.purchasable ? (
            <Badge tone="gebucht">Verfügbar</Badge>
          ) : (
            <Badge tone="neu">Noch nicht verfügbar</Badge>
          )}
        </div>
        <Button kind="primary" size="small" loading={busy} disabled={!group.purchasable || pending === 0} onClick={notify}>
          Alle benachrichtigen ({pending})
        </Button>
      </div>
      <p className="m-0">
        <span className="knglmrt-num font-bold">{pending}</span> warten
        {group.notified ? (
          <>
            , <span className="knglmrt-num">{group.notified}</span> schon benachrichtigt
          </>
        ) : null}
        {Object.keys(group.variants).length > 0
          ? ` · ${Object.entries(group.variants)
              .map(([variant, count]) => `${variant}: ${count}`)
              .join(", ")}`
          : ""}
      </p>
      {!group.purchasable && !group.missing ? (
        <p className="m-0 text-muted-foreground">
          Die Mails gehen raus, sobald das Produkt im CMS „Verfügbar“ ist und Preis und Bestand stimmen.
        </p>
      ) : null}
      {result ? <p className="m-0">{result}</p> : null}
      {error ? <p className="m-0 text-primary">{error}</p> : null}
      <details>
        <summary className="cursor-pointer text-muted-foreground">Einträge</summary>
        <ul className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
          {group.entries.map((entry) => (
            <li key={entry.id} className="grid grid-cols-[90px_minmax(0,1fr)] gap-2 md:grid-cols-[90px_minmax(0,1fr)_minmax(0,1fr)_140px]">
              <span className="knglmrt-num text-muted-foreground">{date(entry.createdAt)}</span>
              <span className="break-all">{entry.email}</span>
              <span>{entry.variants.join(", ")}</span>
              <span className="text-muted-foreground">
                {entry.notifiedAt ? `benachrichtigt ${date(entry.notifiedAt)}` : "wartet"}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}

export default function WaitlistClient({ groups }: Readonly<{ groups: WaitlistGroup[] }>) {
  if (groups.length === 0) {
    return <p className="m-0 text-muted-foreground">Noch niemand auf der Warteliste.</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => (
        <GroupCard key={group.productId} group={group} />
      ))}
    </div>
  );
}
