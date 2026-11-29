// Mails des Shops per SMTP: Bestellbestätigung, Zahlung eingegangen,
// abholbereit, Warteliste („jetzt erhältlich“) und die Info an den Verein.
// Texte zuerst als Klartext; die HTML-Fassung entsteht daraus.
import "server-only";

import { sendSmtpMail } from "@/lib/smtp-mail";

import { loadShopBankDetails } from "./campai";
import { SHOP_PICKUP_LINE } from "./config";
import { formatEuro } from "./format";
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

const send = (to: string, subject: string, text: string) =>
  sendSmtpMail({ to, subject, text, html: textToHtml(text) });

const itemLines = (order: ShopOrder) =>
  [
    ...order.items.map(
      (item) =>
        `${item.qty} × ${item.title}${item.variant ? ` (${item.variant})` : ""}: ${formatEuro(item.unitCents * item.qty)}`,
    ),
    `Gesamt: ${formatEuro(order.totalCents)}`,
  ].join("\n");

export const transferReference = (order: ShopOrder) =>
  order.campai.invoiceNumber
    ? `${order.campai.invoiceNumber} ${order.number}`
    : order.number;

export const mailOrderConfirmation = async (order: ShopOrder, orderUrl: string) => {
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
      : "Deine PayPal-Zahlung ist angekommen. Wir schreiben dir, sobald deine Bestellung abholbereit ist.",
    `Abholung: ${SHOP_PICKUP_LINE}. Wir versenden nicht.`,
    `Deine Bestellung jederzeit ansehen: ${orderUrl}`,
    "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
  ].join("\n\n");
  return send(order.email, `Deine Bestellung ${order.number}`, text);
};

export const mailPaymentReceived = (order: ShopOrder, orderUrl: string) =>
  send(
    order.email,
    `Zahlung eingegangen: ${order.number}`,
    [
      `Hallo ${order.firstName},`,
      `deine Überweisung für die Bestellung ${order.number} ist angekommen. Wir legen alles zurück und schreiben dir, sobald du abholen kannst.`,
      itemLines(order),
      `Bestellung ansehen: ${orderUrl}`,
      "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
    ].join("\n\n"),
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
  unsubscribeUrl: string,
) =>
  send(
    entry.email,
    `Jetzt erhältlich: ${product.title}`,
    [
      "Hallo,",
      `du hattest dich für „${product.title}“ auf die Warteliste gesetzt${entry.variants.length ? ` (${entry.variants.join(", ")})` : ""}. Jetzt ist es da${product.priceCents ? ` – für ${formatEuro(product.priceCents)}` : ""}.`,
      `Hier geht's zum Shop: ${productUrl}`,
      "Das war die einzige Mail, die du von der Warteliste bekommst.",
      `Falls du doch nichts mehr hören willst: ${unsubscribeUrl}`,
      "Viele Grüße\ndie vielen Gesichter des Konglomerat e.V.",
    ].join("\n\n"),
  );

/** Info an den Verein; ohne SHOP_NOTIFY_EMAIL bleibt es still. */
export const mailShopTeam = (subject: string, text: string) => {
  const to = process.env.SHOP_NOTIFY_EMAIL?.trim();
  if (!to) return Promise.resolve(null);
  return send(to, subject, text);
};
