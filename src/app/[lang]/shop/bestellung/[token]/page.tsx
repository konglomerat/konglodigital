// Bestätigung einer Bestellung, erreichbar über den geheimen Link aus Kasse
// und Mail. Bei Vorkasse mit den Überweisungsdaten; nach PayPal prüft die
// Client-Komponente zuerst die Zahlung.
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import Badge, { type BadgeTone } from "@/components/knglmrt/Badge";
import Button from "@/components/knglmrt/Button";
import Divider from "@/components/knglmrt/Divider";
import Face from "@/components/knglmrt/Face";
import { SHOP_PICKUP_LINE } from "@/lib/shop/config";
import { formatEuro, includedVatCents, SHOP_VAT_RATE } from "@/lib/shop/format";
import { loadShopBankDetails, refreshInvoiceReference } from "@/lib/shop/campai";
import { transferReference } from "@/lib/shop/mails";
import { getOrderByToken } from "@/lib/shop/store";
import { ORDER_STATUS_LABEL, type ShopOrder, type ShopOrderStatus } from "@/lib/shop/types";

import OrderClientEffects from "./OrderClientEffects";

export const metadata: Metadata = {
  title: "Bestellung",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

const STATUS_TONE: Record<ShopOrderStatus, BadgeTone> = {
  awaiting_payment: "wartet",
  paid: "gebucht",
  ready: "gebucht",
  picked_up: "neutral",
  cancelled: "offen",
  expired: "offen",
};

const pickupText = (order: ShopOrder) => {
  switch (order.status) {
    case "awaiting_payment":
      return order.paymentMethod === "vorkasse"
        ? `Sobald deine Überweisung da ist, legen wir deine Bestellung zurück und schreiben dir an ${order.email}, wann du sie abholen kannst.`
        : "Die Zahlung bei PayPal ist noch nicht abgeschlossen.";
    case "paid":
      return `Deine Zahlung ist angekommen. Wir schreiben dir an ${order.email}, sobald deine Bestellung abholbereit ist.`;
    case "ready":
      return "Deine Bestellung liegt zur Abholung bereit. Bring die Bestellnummer mit.";
    case "picked_up":
      return "Abgeholt. Viel Freude damit!";
    case "cancelled":
      return "Diese Bestellung wurde storniert.";
    case "expired":
      return "Die Zahlung wurde nicht abgeschlossen. Die Bestellung ist verfallen – du kannst gern neu bestellen.";
  }
};

export default async function ShopOrderPage({
  params,
  searchParams,
}: Readonly<{
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  const { token } = await params;
  const query = await searchParams;
  const stored = await getOrderByToken(token).catch(() => null);
  if (!stored) notFound();
  // Ältere Vorkasse-Bestellungen kennen den Campai-Verwendungszweck noch nicht.
  const order =
    stored.paymentMethod === "vorkasse" && stored.status === "awaiting_payment"
      ? await refreshInvoiceReference(stored).catch(() => stored)
      : stored;

  const needsCapture =
    query.paypal === "return" &&
    order.paymentMethod === "paypal" &&
    (order.status === "awaiting_payment" || order.status === "expired");
  const placed =
    order.paymentMethod === "vorkasse"
      ? order.status !== "cancelled"
      : ["paid", "ready", "picked_up"].includes(order.status);
  const showTransfer = order.paymentMethod === "vorkasse" && order.status === "awaiting_payment";
  const bank = showTransfer ? await loadShopBankDetails() : null;

  return (
    <div className="grid items-start gap-12 pt-10 pb-12 md:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-5">
        <div className="flex items-end gap-1" aria-hidden>
          <Face number={3} size={84} />
          <Face number={12} size={104} flip />
          <Face number={26} size={76} />
        </div>
        <div className="flex flex-col gap-1">
          <span className="knglmrt-card-title uppercase">Vielen Dank</span>
          <span>sagen die vielen Gesichter des Konglomerat e.V.</span>
        </div>
        <Divider number={2} color="var(--knglmrt-pink-100)" width={220} />

        <OrderClientEffects token={token} needsCapture={needsCapture} placed={placed} />

        {needsCapture ? null : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span>Bestellnummer</span>
              <span className="knglmrt-num font-bold">{order.number}</span>
              <Badge tone={STATUS_TONE[order.status]}>{ORDER_STATUS_LABEL[order.status]}</Badge>
            </div>
            <p className="m-0 max-w-[52ch] text-pretty">{pickupText(order)}</p>
          </>
        )}
        <div className="flex flex-col gap-0.5">
          <span className="font-bold">Abholung</span>
          <span>{SHOP_PICKUP_LINE}</span>
        </div>
        <Button href="/shop" kind="secondary" className="self-start">
          Zurück zum Shop
        </Button>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        {showTransfer ? (
          <div className="knglmrt-border">
            <div className="knglmrt-border-b bg-primary-soft px-5 py-2.5">
              <span className="knglmrt-caption text-primary">Überweisung</span>
            </div>
            <dl className="m-0 grid grid-cols-[150px_minmax(0,1fr)] gap-x-4 gap-y-2.5 px-5 py-4">
              <dt>Empfänger:</dt>
              <dd className="m-0">{bank?.holder ?? "Konglomerat e.V."}</dd>
              {bank ? (
                <>
                  <dt>IBAN:</dt>
                  <dd className="knglmrt-num m-0">{bank.iban}</dd>
                  {bank.bic ? (
                    <>
                      <dt>BIC:</dt>
                      <dd className="knglmrt-num m-0">{bank.bic}</dd>
                    </>
                  ) : null}
                  {bank.bankName ? (
                    <>
                      <dt>Bank:</dt>
                      <dd className="m-0">{bank.bankName}</dd>
                    </>
                  ) : null}
                </>
              ) : null}
              <dt>Betrag:</dt>
              <dd className="knglmrt-num m-0 font-bold">{formatEuro(order.totalCents)}</dd>
              <dt>Verwendungszweck:</dt>
              <dd className="knglmrt-num m-0 font-bold">{transferReference(order)}</dd>
            </dl>
            <p className="m-0 px-5 pb-4 text-pretty">
              {bank
                ? "Bitte überweise den Betrag mit diesem Verwendungszweck. Die Daten schicken wir dir auch per Mail."
                : "Die Bankverbindung schicken wir dir per Mail."}
            </p>
          </div>
        ) : null}

        <div className="flex flex-col gap-2.5 bg-muted px-5 py-5">
          <span className="knglmrt-label">Bestellt</span>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {order.items.map((item) => (
              <li key={`${item.productId}-${item.variant}`} className="flex justify-between gap-3">
                <span className="min-w-0 flex-auto">
                  {item.qty} × {item.title}
                  {item.variant ? ` · ${item.variant}` : ""}
                </span>
                <span className="knglmrt-num flex-none whitespace-nowrap">
                  {formatEuro(item.unitCents * item.qty)}
                </span>
              </li>
            ))}
          </ul>
          {order.couponCode ? (
            <div className="flex justify-between gap-3">
              <span className="min-w-0 flex-auto">
                Gutschein <span className="knglmrt-num">{order.couponCode}</span>
              </span>
              <span className="knglmrt-num flex-none whitespace-nowrap">
                −{formatEuro(order.discountCents)}
              </span>
            </div>
          ) : null}
          <div className="flex justify-between gap-3 knglmrt-border-t pt-2.5">
            <span className="font-bold">Gesamt</span>
            <span className="knglmrt-num font-bold">{formatEuro(order.totalCents)}</span>
          </div>
          <span className="self-end text-muted-foreground">
            inkl. {SHOP_VAT_RATE} % MwSt. ({formatEuro(includedVatCents(order.totalCents))})
          </span>
        </div>
      </div>
    </div>
  );
}
