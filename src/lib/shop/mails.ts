// Mails des Shops per SMTP: Bestellbestätigung (mit AGB und
// Widerrufsbelehrung als PDF), Zahlung eingegangen, Zahlungserinnerung,
// Storno, abholbereit, Warteliste („jetzt erhältlich“) und die Info an den
// Verein.
// Texte zuerst als Klartext; die HTML-Fassung entsteht daraus.
import "server-only";

import { type SmtpAttachment, sendSmtpMail } from "@/lib/smtp-mail";

import { loadShopBankDetails } from "./campai";
import { SHOP_PICKUP_LINE, VORKASSE_DUE_DAYS } from "./config";
import { formatEuro, includedVatCents, SHOP_VAT_RATE } from "./format";
import { loadShopLegalAttachments } from "./legal";
import type { ShopOrder, ShopProduct, ShopWaitlistEntry } from "./types";

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const textToHtml = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((paragraph) =>
      `<p>${escapeHtml(paragraph)
        .replaceAll("\n", "<br>")
        .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')}</p>`,
    )
    .join("\n");

const send = (to: string, subject: string, text: string, attachments?: SmtpAttachment[]) =>
  sendSmtpMail({ to, subject, text, html: textToHtml(text), attachments });

/** Die Campai-Rechnung als Mailanhang. */
export const invoiceAttachment = (order: ShopOrder, pdf: Uint8Array): SmtpAttachment => ({
  filename: `Rechnung ${order.campai.invoiceNumber ?? order.number}.pdf`.replace(/[\\/:*?"<>|]/g, "-"),
  content: pdf,
  contentType: "application/pdf",
});

const invoiceLine = (invoice: SmtpAttachment | null | undefined) =>
  invoice ? "Deine Rechnung hängt als PDF an." : "";

const itemLines = (order: ShopOrder) =>
  [
    ...order.items.map(
      (item) =>
        `${item.qty} × ${item.title}${item.variant ? ` (${item.variant})` : ""}: ${formatEuro(item.unitCents * item.qty)}`,
    ),
    ...(order.couponCode
      ? [`Gutschein ${order.couponCode}: −${formatEuro(order.discountCents)}`]
      : []),
    `Gesamt: ${formatEuro(order.totalCents)} (inkl. ${SHOP_VAT_RATE} % MwSt. ${formatEuro(includedVatCents(order.totalCents))})`,
  ].join("\n");

/**
 * Verwendungszweck für Vorkasse: genau der, den Campai auf die Rechnung
 * druckt, sonst ordnet Campai die Überweisung nicht selbst zu. Ohne
 * Campai-Rechnung bleibt nur die Bestellnummer.
 */
export const transferReference = (order: ShopOrder) =>
  order.campai.paymentReference ?? order.campai.invoiceNumber ?? order.number;

const bankLines = async (order: ShopOrder) => {
  const bank = await loadShopBankDetails();
  return bank
    ? [
        `Empfänger: ${bank.holder}`,
        `IBAN: ${bank.iban}`,
        bank.bic ? `BIC: ${bank.bic}` : "",
        `Betrag: ${formatEuro(order.totalCents)}`,
        `Verwendungszweck: ${transferReference(order)}`,
      ]
        .filter(Boolean)
        .join("\n")
    : [`Betrag: ${formatEuro(order.totalCents)}`, `Verwendungszweck: ${transferReference(order)}`].join("\n");
};

const dateLabel = (value: Date) =>
  new Intl.DateTimeFormat("de-DE", { dateStyle: "long", timeZone: "Europe/Berlin" }).format(value);

/**
 * Die Vertragsbestätigung. AGB und Widerrufsbelehrung hängen als PDF an
 * (§ 312f BGB); fehlen sie, geht die Mail trotzdem raus und der Verein
 * bekommt Bescheid, damit er sie nachschickt.
 */
export const mailOrderConfirmation = async (
  order: ShopOrder,
  orderUrl: string,
  invoice?: SmtpAttachment | null,
) => {
  const isVorkasse = order.paymentMethod === "vorkasse";
  const [legal, bank] = await Promise.all([
    loadShopLegalAttachments(),
    isVorkasse ? bankLines(order) : Promise.resolve(""),
  ]);
  const text = [
    `Hallo ${order.firstName},`,
    `danke für deine Bestellung ${order.number} im Konglomerat-Shop. Hiermit bestätigen wir deine Bestellung.`,
    itemLines(order),
    isVorkasse
      ? [
          `Bitte überweise den Betrag innerhalb von ${VORKASSE_DUE_DAYS} Tagen auf unser Konto:`,
          bank,
          "Sobald das Geld da ist, legen wir deine Bestellung zurück und schreiben dir, wann du sie abholen kannst.",
        ].join("\n\n")
      : [
          "Deine PayPal-Zahlung ist angekommen.",
          invoiceLine(invoice),
          "Wir schreiben dir, sobald deine Bestellung abholbereit ist.",
        ]
          .filter(Boolean)
          .join(" "),
    `Abholung: ${SHOP_PICKUP_LINE}. Wir versenden nicht.`,
    legal.attachments.length > 0
      ? "Unsere AGB und die Widerrufsbelehrung mit dem Muster-Widerrufsformular hängen als PDF an – bitte heb sie auf."
      : "",
    `Deine Bestellung jederzeit ansehen: ${orderUrl}`,
    "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
  ]
    .filter(Boolean)
    .join("\n\n");
  const attachments = [...(invoice ? [invoice] : []), ...legal.attachments];
  const result = await send(
    order.email,
    `Deine Bestellung ${order.number}`,
    text,
    attachments.length > 0 ? attachments : undefined,
  );
  if (legal.missing.length > 0) {
    await mailShopTeam(
      `Shop: Rechtstexte fehlen in der Bestätigung ${order.number}`,
      `In der Bestellbestätigung an ${order.email} fehlt: ${legal.missing.join(", ")}.\n\nDie Texte kommen aus den CMS-Seiten „agb“ und „widerruf“. Bitte prüfen und der Kundschaft die fehlenden Texte per Mail (als PDF oder im Mailtext) nachschicken.`,
    ).catch(() => null);
  }
  return result;
};

/** Vorkasse: Die Zahlungsfrist ist um. Setzt eine Nachfrist bis `deadline`. */
export const mailPaymentReminder = async (order: ShopOrder, orderUrl: string, deadline: Date) =>
  send(
    order.email,
    `Zahlungserinnerung: ${order.number}`,
    [
      `Hallo ${order.firstName},`,
      `für deine Bestellung ${order.number} vom ${dateLabel(new Date(order.createdAt))} ist bei uns noch keine Zahlung angekommen.`,
      itemLines(order),
      `Bitte überweise den Betrag bis zum ${dateLabel(deadline)}:`,
      await bankLines(order),
      "Kommt bis dahin nichts an, stornieren wir die Bestellung und geben die Sachen wieder frei. Hast du schon überwiesen, ist alles gut – dann haben sich unsere Nachrichten gekreuzt.",
      `Bestellung ansehen: ${orderUrl}`,
      "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
    ].join("\n\n"),
  );

export type ShopCancelReason = "unpaid" | "paypal_denied";

export const mailOrderCancelled = (order: ShopOrder, orderUrl: string, reason: ShopCancelReason) =>
  send(
    order.email,
    `Bestellung storniert: ${order.number}`,
    [
      `Hallo ${order.firstName},`,
      reason === "unpaid"
        ? `für deine Bestellung ${order.number} ist auch nach unserer Erinnerung keine Zahlung angekommen. Wir haben sie deshalb storniert.`
        : `PayPal hat die Zahlung für deine Bestellung ${order.number} abgelehnt. Wir haben die Bestellung deshalb storniert; abgebucht wurde nichts.`,
      itemLines(order),
      reason === "unpaid"
        ? "Hast du inzwischen doch überwiesen, melde dich bitte kurz bei uns – dann klären wir das."
        : "Du kannst gern noch einmal bestellen, mit einer anderen Zahlungsquelle oder per Vorkasse.",
      `Bestellung ansehen: ${orderUrl}`,
      "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
    ].join("\n\n"),
  );

export const mailPaymentReceived = (
  order: ShopOrder,
  orderUrl: string,
  invoice?: SmtpAttachment | null,
) =>
  send(
    order.email,
    `Zahlung eingegangen: ${order.number}`,
    [
      `Hallo ${order.firstName},`,
      `deine Überweisung für die Bestellung ${order.number} ist angekommen. Wir legen alles zurück und schreiben dir, sobald du abholen kannst.`,
      itemLines(order),
      invoiceLine(invoice),
      `Bestellung ansehen: ${orderUrl}`,
      "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
    ]
      .filter(Boolean)
      .join("\n\n"),
    invoice ? [invoice] : undefined,
  );

/** Nachzügler: die Rechnung allein, wenn sie beim Zahlungseingang fehlte. */
export const mailInvoice = (order: ShopOrder, orderUrl: string, invoice: SmtpAttachment) =>
  send(
    order.email,
    `Deine Rechnung zur Bestellung ${order.number}`,
    [
      `Hallo ${order.firstName},`,
      `anbei die Rechnung zu deiner bezahlten Bestellung ${order.number}.`,
      itemLines(order),
      `Bestellung ansehen: ${orderUrl}`,
      "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
    ].join("\n\n"),
    [invoice],
  );

export const mailReadyForPickup = (order: ShopOrder, orderUrl: string, pickupNote: string) =>
  send(
    order.email,
    `Abholbereit: ${order.number}`,
    [
      `Hallo ${order.firstName},`,
      `deine Bestellung ${order.number} liegt für dich bereit.`,
      itemLines(order),
      `Abholung: ${SHOP_PICKUP_LINE}.`,
      pickupNote.trim(),
      "Du kannst auch jemand anderen schicken – gib der Person einfach die Bestellnummer mit.",
      `Bestellung ansehen: ${orderUrl}`,
      "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  );

export const mailWaitlistAvailable = (
  entry: ShopWaitlistEntry,
  product: ShopProduct,
  productUrl: string,
) =>
  send(
    entry.email,
    `Jetzt erhältlich: ${product.title}`,
    [
      "Hallo,",
      `du hattest dich für „${product.title}“ auf die Warteliste gesetzt${entry.variants.length ? ` (${entry.variants.join(", ")})` : ""}. Jetzt ist es da${product.priceCents ? ` – für ${formatEuro(product.priceCents)}` : ""}.`,
      `Hier geht's zum Shop: ${productUrl}`,
      "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
    ].join("\n\n"),
  );

/** Info an den Verein; ohne SHOP_NOTIFY_EMAIL bleibt es still. */
export const mailShopTeam = (subject: string, text: string) => {
  const to = process.env.SHOP_NOTIFY_EMAIL?.trim();
  if (!to) return Promise.resolve(null);
  return send(to, subject, text);
};
