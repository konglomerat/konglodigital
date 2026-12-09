// Bestellablauf des Shops: Eingaben prüfen, Warenkorb gegen das CMS
// nachrechnen, Bestellung anlegen, Zahlung abschließen, Vorkasse abgleichen.
// Die Routen unter /api/shop sind nur dünne Hüllen um diese Funktionen.
import "server-only";

import {
  ensureShopInvoice,
  ensureShopPaypalPayment,
  loadShopInvoiceAmountLeft,
  loadShopInvoicePdf,
} from "./campai";
import { evaluateCoupon, normalizeCouponCode } from "./coupons";
import { formatEuro, isValidEmail } from "./format";
import {
  invoiceAttachment,
  mailInvoice,
  mailOrderConfirmation,
  mailPaymentReceived,
  mailShopTeam,
} from "./mails";
import { capturePaypalOrder } from "./paypal";
import { loadShopProductsFresh } from "./products";
import {
  getCouponByCode,
  getOrder,
  historyEntry,
  listAwaitingVorkasseOrders,
  updateOrder,
} from "./store";
import {
  isPurchasable,
  PAYMENT_METHOD_LABEL,
  type CartLine,
  type ShopOrder,
  type ShopCustomerType,
  type ShopOrderItem,
  type ShopPaymentMethod,
} from "./types";

export const siteUrl = () =>
  (
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    "https://digital.konglomerat.org"
  ).replace(/\/+$/, "");

export const orderUrl = (order: ShopOrder) =>
  `${siteUrl()}/shop/bestellung/${order.publicToken}`;

// ------------------------------------------------------------------ Eingaben

export type CheckoutInput = {
  customerType: ShopCustomerType;
  /** Leer bei Privat. */
  companyName: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  addressLine: string;
  zip: string;
  city: string;
  pickupConfirmed: boolean;
  termsAccepted: boolean;
  paymentMethod: ShopPaymentMethod;
  /** Normalisiert, leer ohne Gutschein. */
  couponCode: string;
};

export type CheckoutField = keyof CheckoutInput | "cart";
export type CheckoutErrors = Partial<Record<CheckoutField, string>>;

const text = (value: unknown, max = 200) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export const readCheckoutInput = (raw: Record<string, unknown>): CheckoutInput => ({
  customerType: raw.customerType === "company" ? "company" : "private",
  companyName: raw.customerType === "company" ? text(raw.companyName, 120) : "",
  firstName: text(raw.firstName, 80),
  lastName: text(raw.lastName, 80),
  email: text(raw.email, 200).toLowerCase(),
  phone: text(raw.phone, 40),
  addressLine: text(raw.addressLine, 120),
  zip: text(raw.zip, 10),
  city: text(raw.city, 80),
  pickupConfirmed: raw.pickupConfirmed === true,
  termsAccepted: raw.termsAccepted === true,
  paymentMethod: raw.paymentMethod === "vorkasse" ? "vorkasse" : "paypal",
  couponCode: normalizeCouponCode(raw.couponCode),
});

/** Dieselben Regeln prüft die Kasse im Browser. */
export const validateCheckout = (input: CheckoutInput): CheckoutErrors => {
  const errors: CheckoutErrors = {};
  if (input.customerType === "company" && !input.companyName) {
    errors.companyName = "Bitte gib den Firmennamen für die Rechnung an.";
  }
  if (!input.firstName) errors.firstName = "Bitte gib deinen Vornamen an.";
  if (!input.lastName) errors.lastName = "Bitte gib deinen Nachnamen an.";
  if (!isValidEmail(input.email)) errors.email = "Hierhin schicken wir die Abholinfo.";
  if (!input.addressLine) errors.addressLine = "Für die Rechnung brauchen wir deine Anschrift.";
  if (!/^\d{5}$/.test(input.zip)) errors.zip = "Bitte eine fünfstellige PLZ.";
  if (!input.city) errors.city = "Bitte gib deinen Ort an.";
  if (!input.pickupConfirmed) {
    errors.pickupConfirmed = "Bitte bestätige die Abholung – Versand bieten wir nicht an.";
  }
  if (!input.termsAccepted) {
    errors.termsAccepted = "Ohne Haken dürfen wir leider nicht verkaufen.";
  }
  return errors;
};

export const readCartLines = (raw: unknown): CartLine[] =>
  Array.isArray(raw)
    ? raw
        .map((line) => {
          const value = (line ?? {}) as Record<string, unknown>;
          return {
            productId: text(value.productId, 64),
            variant: text(value.variant, 80),
            qty: Math.floor(Number(value.qty)),
          };
        })
        .filter((line) => line.productId && Number.isFinite(line.qty) && line.qty > 0)
        .slice(0, 30)
    : [];

/**
 * Rechnet den Warenkorb mit frischen CMS-Daten nach. Preise aus dem Browser
 * zählen nie. Gibt die Positionen oder eine Fehlermeldung zurück.
 */
export const priceCart = async (
  lines: CartLine[],
): Promise<{ ok: true; items: ShopOrderItem[]; totalCents: number } | { ok: false; error: string }> => {
  if (lines.length === 0) return { ok: false, error: "Dein Warenkorb ist leer." };

  const products = await loadShopProductsFresh();
  const byId = new Map(products.map((product) => [product.id, product]));
  const items: ShopOrderItem[] = [];
  const qtyByProduct = new Map<string, number>();

  for (const line of lines) {
    const product = byId.get(line.productId);
    if (!product || !isPurchasable(product) || product.priceCents === null) {
      return {
        ok: false,
        error: `${product?.title ?? "Ein Artikel"} ist gerade nicht erhältlich. Bitte nimm ihn aus dem Warenkorb.`,
      };
    }
    if (product.variants.length > 0 && !product.variants.some((v) => v.label === line.variant)) {
      return { ok: false, error: `Bitte wähle bei ${product.title} eine Variante.` };
    }
    const total = (qtyByProduct.get(product.id) ?? 0) + line.qty;
    if (total > product.maxPerOrder) {
      return {
        ok: false,
        error: `Von ${product.title} gehen höchstens ${product.maxPerOrder} Stück je Bestellung.`,
      };
    }
    if (product.remaining !== null && total > product.remaining) {
      return {
        ok: false,
        error:
          product.remaining === 0
            ? `${product.title} ist gerade ausverkauft.`
            : `Von ${product.title} sind nur noch ${product.remaining} Stück da.`,
      };
    }
    qtyByProduct.set(product.id, total);
    items.push({
      productId: product.id,
      slug: product.slug,
      title: product.title,
      variant: product.variants.length > 0 ? line.variant : "",
      unitCents: product.priceCents,
      qty: line.qty,
      costCenter2: product.costCenter2,
    });
  }

  const totalCents = items.reduce((sum, item) => sum + item.unitCents * item.qty, 0);
  return { ok: true, items, totalCents };
};

export type CouponResult =
  | { ok: true; couponCode: string | null; discountCents: number; totalCents: number }
  | { ok: false; error: string };

/**
 * Löst höchstens einen Gutschein gegen den nachgerechneten Warenwert ein.
 * Ohne Code bleibt alles beim Alten.
 */
export const applyCoupon = async (
  rawCode: string,
  subtotalCents: number,
): Promise<CouponResult> => {
  const code = normalizeCouponCode(rawCode);
  if (!code) return { ok: true, couponCode: null, discountCents: 0, totalCents: subtotalCents };
  const check = evaluateCoupon(await getCouponByCode(code), subtotalCents);
  if (!check.ok) return check;
  return {
    ok: true,
    couponCode: code,
    discountCents: check.discountCents,
    totalCents: subtotalCents - check.discountCents,
  };
};

// ------------------------------------------------------------------ Abschluss

const describeError = (error: unknown) =>
  error instanceof Error ? error.message.slice(0, 500) : String(error).slice(0, 500);

/**
 * Campai-Rechnung (und bei PayPal die Zahlung) anlegen. Fehler landen in
 * last_error und als Info an den Verein — die Bestellung selbst gilt
 * trotzdem; in der Verwaltung lässt sich der Schritt wiederholen.
 */
export const syncOrderToCampai = async (order: ShopOrder) => {
  try {
    let next = await ensureShopInvoice(order);
    next = await ensureShopPaypalPayment(next);
    if (next.lastError) {
      next = (await updateOrder(next.id, { lastError: null })) ?? next;
    }
    return next;
  } catch (error) {
    const message = describeError(error);
    console.error(`[shop] Campai für ${order.number} fehlgeschlagen`, error);
    await updateOrder(
      order.id,
      { lastError: message },
      { history: historyEntry(`Campai fehlgeschlagen: ${message}`) },
    ).catch(() => null);
    await mailShopTeam(
      `Shop: Campai-Fehler bei ${order.number}`,
      `Die Bestellung ${order.number} ist gespeichert, aber Campai hat nicht mitgespielt:\n\n${message}\n\nIn der Verwaltung unter Shop → Bestellungen „Rechnung erneut anlegen“.`,
    ).catch(() => null);
    return (await getOrder(order.id)) ?? order;
  }
};

// ------------------------------------------------------------------ Rechnung

const PAID_STATUSES: ShopOrder["status"][] = ["paid", "ready", "picked_up"];

const loadInvoiceAttachment = async (order: ShopOrder) => {
  if (!order.campai.invoiceId) throw new Error("Es gibt noch keine Campai-Rechnung.");
  return invoiceAttachment(order, await loadShopInvoicePdf(order.campai.invoiceId));
};

const recordInvoiceMailed = async (order: ShopOrder) =>
  (await updateOrder(
    order.id,
    { campai: { ...order.campai, invoiceMailedAt: new Date().toISOString() } },
    { history: historyEntry("Rechnung per Mail verschickt") },
  )) ?? order;

/** Ohne Rechnung ging die Mail trotzdem raus; die Verwaltung schickt sie nach. */
const recordInvoiceMissing = async (order: ShopOrder, error: unknown) => {
  const message = `Rechnung nicht verschickt: ${describeError(error)}`;
  console.error(`[shop] ${message} (${order.number})`);
  await mailShopTeam(
    `Shop: Rechnung zu ${order.number} nicht verschickt`,
    `${message}\n\nIn der Verwaltung unter Shop → Bestellungen „Rechnung erneut senden“.`,
  ).catch(() => null);
  return (
    (await updateOrder(order.id, { lastError: message }, { history: historyEntry(message) }).catch(
      () => null,
    )) ?? order
  );
};

/**
 * Die Mail nach dem Zahlungseingang, mit der Campai-Rechnung als PDF: bei
 * PayPal die Bestellbestätigung, bei Vorkasse „Zahlung eingegangen“. Fehlt
 * die Rechnung, geht die Mail ohne sie raus und die Bestellung zeigt den
 * Fehler, bis die Rechnung nachgeschickt ist.
 */
export const mailPaidOrder = async (order: ShopOrder) => {
  let invoice = null;
  let invoiceError: unknown = null;
  try {
    invoice = await loadInvoiceAttachment(order);
  } catch (error) {
    invoiceError = error;
  }
  try {
    if (order.paymentMethod === "paypal") {
      await mailOrderConfirmation(order, orderUrl(order), invoice);
    } else {
      await mailPaymentReceived(order, orderUrl(order), invoice);
    }
  } catch (error) {
    console.error(`[shop] Zahlungsmail ${order.number} nicht verschickt`, error);
    return recordInvoiceMissing(order, error);
  }
  return invoice ? recordInvoiceMailed(order) : recordInvoiceMissing(order, invoiceError);
};

/** Schickt die Rechnung nach, wenn sie beim Zahlungseingang fehlte. */
export const mailMissingInvoice = async (order: ShopOrder) => {
  if (!PAID_STATUSES.includes(order.status) || order.campai.invoiceMailedAt) return order;
  try {
    const invoice = await loadInvoiceAttachment(order);
    await mailInvoice(order, orderUrl(order), invoice);
  } catch (error) {
    return recordInvoiceMissing(order, error);
  }
  const mailed = await recordInvoiceMailed(order);
  return mailed.lastError ? ((await updateOrder(mailed.id, { lastError: null })) ?? mailed) : mailed;
};

export type CompletePaypalResult =
  | { status: "paid"; order: ShopOrder }
  | { status: "pending"; order: ShopOrder }
  | { status: "not_approved"; order: ShopOrder }
  | { status: "failed"; order: ShopOrder; message: string };

/**
 * Nach der Rückkehr von PayPal oder per Webhook: Geld einziehen, Bestellung
 * als bezahlt markieren, Campai und Mails anstoßen. Mehrfach aufrufbar; nur
 * der erste Aufruf, der den Status wechselt, verschickt Mails.
 */
export const completePaypalOrder = async (
  order: ShopOrder,
  runAfter: (task: () => Promise<unknown>) => void,
): Promise<CompletePaypalResult> => {
  if (order.status !== "awaiting_payment" && order.status !== "expired") {
    return { status: "paid", order };
  }
  if (!order.paypalOrderId) {
    return { status: "failed", order, message: "Zu dieser Bestellung gibt es keine PayPal-Zahlung." };
  }

  const capture = await capturePaypalOrder(order.paypalOrderId);
  if (capture.status === "not_approved") return { status: "not_approved", order };
  if (capture.status === "pending") return { status: "pending", order };
  if (capture.status === "failed") {
    await updateOrder(order.id, { lastError: capture.message }, {
      history: historyEntry(`PayPal: ${capture.message}`),
    }).catch(() => null);
    return { status: "failed", order, message: capture.message };
  }

  if (capture.amountCents !== order.totalCents) {
    console.warn(
      `[shop] PayPal-Betrag ${capture.amountCents} ≠ Bestellung ${order.number} (${order.totalCents})`,
    );
  }

  const paid = await updateOrder(
    order.id,
    {
      status: "paid",
      paypalCaptureId: capture.captureId,
      paidAt: new Date().toISOString(),
    },
    {
      history: historyEntry(`Per PayPal bezahlt (${capture.captureId})`),
      // Auch eine abgelaufene Reservierung nehmen wir, wenn das Geld da ist.
      onlyIfStatus: ["awaiting_payment", "expired"],
    },
  );
  if (!paid) {
    // Ein paralleler Aufruf war schneller.
    return { status: "paid", order: (await getOrder(order.id)) ?? order };
  }

  runAfter(async () => {
    const synced = await syncOrderToCampai(paid);
    await mailPaidOrder(synced);
    await mailShopTeam(
      `Shop: neue Bestellung ${paid.number} (PayPal, bezahlt)`,
      describeOrderForTeam(synced),
    ).catch(() => null);
  });
  return { status: "paid", order: paid };
};

export const describeOrderForTeam = (order: ShopOrder) =>
  [
    `${order.number} · ${PAYMENT_METHOD_LABEL[order.paymentMethod]}`,
    ...(order.companyName ? [`Firma: ${order.companyName}`] : []),
    `${order.firstName} ${order.lastName} <${order.email}>${order.phone ? ` · ${order.phone}` : ""}`,
    ...order.items.map(
      (item) => `${item.qty} × ${item.title}${item.variant ? ` (${item.variant})` : ""}`,
    ),
    ...(order.couponCode
      ? [`Gutschein ${order.couponCode}: −${formatEuro(order.discountCents)}`]
      : []),
    `Gesamt: ${formatEuro(order.totalCents)}`,
    `Verwaltung: ${siteUrl()}/admin/shop/bestellungen`,
  ].join("\n");

/**
 * Prüft offene Vorkasse-Bestellungen gegen Campai: Ist die Rechnung bezahlt
 * (Bankabgleich in Campai), wird die Bestellung „bezahlt“ und die Kundschaft
 * bekommt Bescheid. Läuft auf den Campai-Webhook postings.created und beim
 * Öffnen der Bestellliste.
 */
export const reconcileVorkasseOrders = async () => {
  const open = await listAwaitingVorkasseOrders();
  const changed: ShopOrder[] = [];
  for (const order of open) {
    if (!order.campai.invoiceId) continue;
    const left = await loadShopInvoiceAmountLeft(order.campai.invoiceId).catch(() => null);
    if (left === null || left > 0) continue;
    const paid = await updateOrder(
      order.id,
      { status: "paid", paidAt: new Date().toISOString() },
      {
        history: historyEntry("Überweisung in Campai zugeordnet"),
        onlyIfStatus: ["awaiting_payment"],
      },
    );
    if (!paid) continue;
    changed.push(await mailPaidOrder(paid));
  }
  return changed;
};
