"use client";

// Bestellliste der Shop-Verwaltung: oben die Statusfilter, darunter je
// Bestellung eine aufklappbare Zeile mit Kontakt, Positionen, Campai-Stand,
// Verlauf und den Aktionen, die im aktuellen Status Sinn ergeben.
import { useMemo, useState } from "react";

import Badge, { type BadgeTone } from "@/components/knglmrt/Badge";
import Button from "@/components/knglmrt/Button";
import { cn } from "@/components/knglmrt/FieldShell";
import Textarea from "@/components/knglmrt/Textarea";
import { formatEuro } from "@/lib/shop/format";
import {
  isVorkasseOverdue,
  ORDER_STATUS_LABEL,
  PAYMENT_METHOD_LABEL,
  type ShopOrder,
  type ShopOrderStatus,
} from "@/lib/shop/types";
import type {
  ShopAdminAction,
  ShopAdminActionResponse,
} from "@/app/api/admin/shop/orders/[id]/route";

const STATUS_TONE: Record<ShopOrderStatus, BadgeTone> = {
  awaiting_payment: "wartet",
  paid: "offen",
  ready: "gebucht",
  picked_up: "neutral",
  cancelled: "neutral",
  expired: "neutral",
};

const FILTERS: Array<{ key: string; label: string; statuses: ShopOrderStatus[] | null }> = [
  { key: "todo", label: "Zu packen", statuses: ["paid"] },
  { key: "open", label: "Zahlung offen", statuses: ["awaiting_payment"] },
  { key: "ready", label: "Abholbereit", statuses: ["ready"] },
  { key: "done", label: "Erledigt", statuses: ["picked_up", "cancelled", "expired"] },
  { key: "all", label: "Alle", statuses: null },
];

const dateTime = (value: string) =>
  new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short" }).format(new Date(value));

function OrderRow({
  order,
  onChange,
}: Readonly<{ order: ShopOrder; onChange: (order: ShopOrder) => void }>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const run = async (action: ShopAdminAction, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(action.action);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch(`/api/admin/shop/orders/${order.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(action),
      });
      const result = (await response.json().catch(() => null)) as ShopAdminActionResponse | null;
      if (!result?.ok) {
        setError(result && !result.ok ? result.error : "Das hat nicht geklappt.");
        return;
      }
      onChange(result.order);
      setMessage(result.message ?? null);
    } catch {
      setError("Keine Verbindung.");
    } finally {
      setBusy(null);
    }
  };

  const itemsText = order.items
    .map((item) => `${item.qty} × ${item.title}${item.variant ? ` (${item.variant})` : ""}`)
    .join(", ");

  return (
    <li className="knglmrt-border-b">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="grid w-full cursor-pointer grid-cols-[minmax(110px,auto)_minmax(0,1fr)] items-center gap-x-4 gap-y-1 bg-transparent px-4 py-3 text-left text-foreground hover:bg-muted md:grid-cols-[130px_minmax(0,1.2fr)_minmax(0,2fr)_110px_150px]"
      >
        <span className="knglmrt-num font-bold">{order.number}</span>
        <span className="truncate">
          {order.companyName ? `${order.companyName} · ` : ""}
          {order.firstName} {order.lastName}
        </span>
        <span className="col-span-2 truncate text-muted-foreground md:col-span-1">{itemsText}</span>
        <span className="knglmrt-num md:text-right">{formatEuro(order.totalCents)}</span>
        <span className="flex flex-wrap items-center gap-1.5 md:justify-end">
          <Badge tone={STATUS_TONE[order.status]}>{ORDER_STATUS_LABEL[order.status]}</Badge>
          {isVorkasseOverdue(order) ? <Badge tone="offen">Überfällig</Badge> : null}
          {order.lastError ? <Badge tone="offen">Fehler</Badge> : null}
        </span>
      </button>

      {open ? (
        <div className="grid gap-6 bg-muted/40 px-4 pt-2 pb-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="flex flex-col gap-3">
            <dl className="m-0 grid grid-cols-[130px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
              <dt className="text-muted-foreground">Bestellt</dt>
              <dd className="m-0">{dateTime(order.createdAt)}</dd>
              <dt className="text-muted-foreground">Zahlung</dt>
              <dd className="m-0">
                {PAYMENT_METHOD_LABEL[order.paymentMethod]}
                {order.paidAt ? ` · bezahlt ${dateTime(order.paidAt)}` : ""}
              </dd>
              {order.paymentRemindedAt ? (
                <>
                  <dt className="text-muted-foreground">Erinnert</dt>
                  <dd className="m-0">{dateTime(order.paymentRemindedAt)}</dd>
                </>
              ) : null}
              <dt className="text-muted-foreground">E-Mail</dt>
              <dd className="m-0 break-all">
                <a href={`mailto:${order.email}`}>{order.email}</a>
              </dd>
              {order.phone ? (
                <>
                  <dt className="text-muted-foreground">Telefon</dt>
                  <dd className="knglmrt-num m-0">{order.phone}</dd>
                </>
              ) : null}
              {order.companyName ? (
                <>
                  <dt className="text-muted-foreground">Firma</dt>
                  <dd className="m-0">{order.companyName}</dd>
                </>
              ) : null}
              <dt className="text-muted-foreground">Anschrift</dt>
              <dd className="m-0">
                {order.addressLine}, {order.zip} {order.city}
              </dd>
              <dt className="text-muted-foreground">Campai</dt>
              <dd className="m-0">
                {order.campai.invoiceId
                  ? `Rechnung ${order.campai.invoiceNumber ?? "(ohne Nr.)"} · Debitor ${order.campai.debtorAccount ?? "?"}${order.campai.paymentId ? " · Zahlung gebucht" : ""}${order.campai.invoiceMailedAt ? " · an Kundschaft verschickt" : ""}`
                  : "noch keine Rechnung"}
              </dd>
              {order.paypalCaptureId ? (
                <>
                  <dt className="text-muted-foreground">PayPal</dt>
                  <dd className="knglmrt-num m-0 break-all">{order.paypalCaptureId}</dd>
                </>
              ) : null}
            </dl>
            <ul className="m-0 flex list-none flex-col gap-1 knglmrt-border-t p-0 pt-2">
              {order.items.map((item) => (
                <li key={`${item.productId}-${item.variant}`} className="flex justify-between gap-3">
                  <span>
                    {item.qty} × {item.title}
                    {item.variant ? ` · ${item.variant}` : ""}
                  </span>
                  <span className="knglmrt-num">{formatEuro(item.unitCents * item.qty)}</span>
                </li>
              ))}
              {order.couponCode ? (
                <li className="flex justify-between gap-3">
                  <span>
                    Gutschein <span className="knglmrt-num">{order.couponCode}</span>
                  </span>
                  <span className="knglmrt-num">−{formatEuro(order.discountCents)}</span>
                </li>
              ) : null}
            </ul>
            {order.lastError ? (
              <p className="m-0 bg-destructive-soft px-3 py-2 text-pretty">{order.lastError}</p>
            ) : null}
          </div>

          <div className="flex flex-col gap-3">
            {order.status === "paid" ? (
              <div className="flex flex-col gap-2">
                <Textarea
                  label="Hinweis in der Abholmail (optional)"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  rows={3}
                  hint="z. B. Abholzeiten: Di und Do 17–20 Uhr"
                />
                <Button
                  kind="primary"
                  size="small"
                  loading={busy === "ready"}
                  onClick={() => run({ action: "ready", note })}
                  className="self-start"
                >
                  Abholbereit – Mail senden
                </Button>
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">
              {order.status === "awaiting_payment" && order.paymentMethod === "vorkasse" ? (
                <>
                  <Button kind="secondary" size="small" loading={busy === "check-payment"} onClick={() => run({ action: "check-payment" })}>
                    Zahlung in Campai prüfen
                  </Button>
                  <Button
                    kind="quiet"
                    size="small"
                    loading={busy === "mark-paid"}
                    onClick={() => run({ action: "mark-paid" }, "Wirklich als bezahlt markieren? Die Kundschaft bekommt eine Mail.")}
                  >
                    Als bezahlt markieren
                  </Button>
                </>
              ) : null}
              {order.status === "paid" || order.status === "ready" ? (
                <Button kind="secondary" size="small" loading={busy === "picked-up"} onClick={() => run({ action: "picked-up" })}>
                  Abgeholt
                </Button>
              ) : null}
              {order.lastError || (!order.campai.invoiceId && order.status !== "cancelled" && order.status !== "expired" && !(order.paymentMethod === "paypal" && order.status === "awaiting_payment")) ? (
                <Button kind="quiet" size="small" loading={busy === "retry-campai"} onClick={() => run({ action: "retry-campai" })}>
                  {order.lastError?.startsWith("Rechnung nicht verschickt") ? "Rechnung erneut senden" : "Rechnung erneut anlegen"}
                </Button>
              ) : null}
              {order.status !== "cancelled" && order.status !== "picked_up" ? (
                <Button
                  kind="danger-secondary"
                  size="small"
                  loading={busy === "cancel"}
                  onClick={() =>
                    run(
                      { action: "cancel" },
                      "Bestellung stornieren? Rechnung und ggf. PayPal-Erstattung musst du in Campai bzw. PayPal selbst erledigen.",
                    )
                  }
                >
                  Stornieren
                </Button>
              ) : null}
            </div>
            {message ? <p className="m-0">{message}</p> : null}
            {error ? <p className="m-0 text-primary">{error}</p> : null}
            <details className="mt-2">
              <summary className="cursor-pointer text-muted-foreground">Verlauf</summary>
              <ol className="m-0 mt-2 flex list-none flex-col gap-1 p-0">
                {order.history.map((entry, index) => (
                  <li key={`${entry.at}-${index}`} className="grid grid-cols-[120px_minmax(0,1fr)] gap-2">
                    <span className="knglmrt-num text-muted-foreground">{dateTime(entry.at)}</span>
                    <span>
                      {entry.action}
                      {entry.by !== "system" ? <span className="text-muted-foreground"> · {entry.by}</span> : null}
                    </span>
                  </li>
                ))}
              </ol>
            </details>
          </div>
        </div>
      ) : null}
    </li>
  );
}

export default function OrdersClient({ initialOrders }: Readonly<{ initialOrders: ShopOrder[] }>) {
  const [orders, setOrders] = useState(initialOrders);
  const [filter, setFilter] = useState(() =>
    initialOrders.some((order) => order.status === "paid") ? "todo" : "all",
  );

  const counts = useMemo(
    () =>
      Object.fromEntries(
        FILTERS.map((entry) => [
          entry.key,
          entry.statuses
            ? orders.filter((order) => entry.statuses!.includes(order.status)).length
            : orders.length,
        ]),
      ) as Record<string, number>,
    [orders],
  );
  const active = FILTERS.find((entry) => entry.key === filter) ?? FILTERS[FILTERS.length - 1];
  const visible = active.statuses
    ? orders.filter((order) => active.statuses!.includes(order.status))
    : orders;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-1" role="tablist" aria-label="Status">
        {FILTERS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            role="tab"
            aria-selected={entry.key === filter}
            onClick={() => setFilter(entry.key)}
            className={cn(
              "cursor-pointer border-0 px-3 py-1.5 transition",
              entry.key === filter
                ? "bg-foreground font-bold text-background"
                : "bg-transparent text-foreground hover:bg-primary-soft",
            )}
          >
            {entry.label} <span className="knglmrt-num">{counts[entry.key]}</span>
          </button>
        ))}
      </div>

      {visible.length === 0 ? (
        <p className="m-0 text-muted-foreground">Keine Bestellungen in dieser Auswahl.</p>
      ) : (
        <ul className="m-0 list-none knglmrt-border p-0 [&>li:last-child]:border-b-0">
          {visible.map((order) => (
            <OrderRow
              key={order.id}
              order={order}
              onChange={(next) =>
                setOrders((current) => current.map((entry) => (entry.id === next.id ? next : entry)))
              }
            />
          ))}
        </ul>
      )}
    </div>
  );
}
