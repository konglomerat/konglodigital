// Mails des Shops per SMTP: Bestellbestätigung, Zahlung eingegangen,
// abholbereit, Warteliste („jetzt erhältlich“) und die Info an den Verein.
// Texte zuerst als Klartext; die HTML-Fassung entsteht daraus.
import "server-only";

import { type SmtpAttachment, sendSmtpMail } from "@/lib/smtp-mail";

import { loadShopBankDetails } from "./campai";
import { SHOP_PICKUP_LINE } from "./config";
import { formatEuro, includedVatCents, SHOP_VAT_RATE } from "./format";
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

export const mailOrderConfirmation = async (
  order: ShopOrder,
  orderUrl: string,
  invoice?: SmtpAttachment | null,
) => {
  const bank = order.paymentMethod === "vorkasse" ? await loadShopBankDetails() : null;
  const isVorkasse = order.paymentMethod === "vorkasse";
  const text = [
    `Hallo ${order.firstName},`,
    `danke für deine Bestellung ${order.number} im Konglomerat-Shop.`,
    itemLines(order),
    isVorkasse
      ? [
          "Bitte überweise den Betrag auf unser Konto:",
          bank
            ? [
                `Empfänger: ${bank.holder}`,
                `IBAN: ${bank.iban}`,
                bank.bic ? `BIC: ${bank.bic}` : "",
                `Betrag: ${formatEuro(order.totalCents)}`,
                `Verwendungszweck: ${transferReference(order)}`,
              ]
                .filter(Boolean)
                .join("\n")
            : `Verwendungszweck: ${transferReference(order)}`,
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
    `Deine Bestellung jederzeit ansehen: ${orderUrl}`,
    "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
  ].join("\n\n");
  return send(order.email, `Deine Bestellung ${order.number}`, text, invoice ? [invoice] : undefined);
};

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
