// PayPal Checkout über die Orders API v2, ohne SDK. Campai kann keine
// Online-Zahlung per API anstoßen (paymentIntent entsteht nur in Campais
// eigenen Buchungsseiten), deshalb kassiert der Shop selbst und trägt die
// Zahlung danach in die Campai-Rechnung ein.
//
// Ablauf: Bestellung anlegen → PayPal-Order (intent CAPTURE) → Weiterleitung
// zum approve-Link → Rückkehr auf /shop/bestellung/{token}?paypal=return →
// Capture auf dem Server. Der Webhook PAYMENT.CAPTURE.COMPLETED fängt den
// Fall ab, dass jemand nach dem Bezahlen den Tab schließt. Bricht jemand bei
// PayPal ab, führt cancel_url mit dem Bestell-Token zurück zur Kasse, die die
// Bestellung dann storniert und Bestand und Gutschein sofort freigibt.
import "server-only";

import type { ShopOrder } from "./types";

export class PaypalConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaypalConfigurationError";
  }
}

const apiBase = () =>
  process.env.PAYPAL_ENV?.trim().toLowerCase() === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";

const credentials = () => {
  const clientId = process.env.PAYPAL_CLIENT_ID?.trim();
  const secret = process.env.PAYPAL_CLIENT_SECRET?.trim();
  if (!clientId || !secret) {
    throw new PaypalConfigurationError(
      "PayPal ist nicht eingerichtet (PAYPAL_CLIENT_ID/PAYPAL_CLIENT_SECRET fehlen).",
    );
  }
  return { clientId, secret };
};

export const isPaypalConfigured = () =>
  Boolean(process.env.PAYPAL_CLIENT_ID?.trim() && process.env.PAYPAL_CLIENT_SECRET?.trim());

let cachedToken: { value: string; expiresAt: number; base: string } | null = null;

const getAccessToken = async () => {
  const base = apiBase();
  if (cachedToken && cachedToken.base === base && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.value;
  }
  const { clientId, secret } = credentials();
  const response = await fetch(`${base}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`PayPal-Anmeldung fehlgeschlagen (HTTP ${response.status}): ${body.slice(0, 300)}`);
  }
  const payload = (await response.json()) as { access_token: string; expires_in: number };
  cachedToken = {
    value: payload.access_token,
    expiresAt: Date.now() + payload.expires_in * 1000,
    base,
  };
  return payload.access_token;
};

const paypalFetch = async <T>(
  path: string,
  init: { method: "GET" | "POST"; body?: unknown; requestId?: string },
): Promise<{ ok: boolean; status: number; data: T | null; raw: string }> => {
  const token = await getAccessToken();
  const response = await fetch(`${apiBase()}${path}`, {
    method: init.method,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(init.requestId ? { "PayPal-Request-Id": init.requestId } : {}),
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  const raw = await response.text();
  let data: T | null = null;
  try {
    data = raw ? (JSON.parse(raw) as T) : null;
  } catch {
    data = null;
  }
  return { ok: response.ok, status: response.status, data, raw };
};

const money = (cents: number) => ({
  currency_code: "EUR",
  value: (cents / 100).toFixed(2),
});

export type PaypalOrder = {
  id: string;
  status: string;
  links?: Array<{ href: string; rel: string }>;
  purchase_units?: Array<{
    custom_id?: string;
    payments?: {
      captures?: Array<{ id: string; status: string; amount?: { value: string } }>;
    };
  }>;
};

export const createPaypalOrder = async (order: ShopOrder, siteUrl: string) => {
  const items = order.items.map((item) => ({
    name: (item.variant ? `${item.title} · ${item.variant}` : item.title).slice(0, 127),
    quantity: String(item.qty),
    unit_amount: money(item.unitCents),
    category: "PHYSICAL_GOODS",
  }));

  const result = await paypalFetch<PaypalOrder>("/v2/checkout/orders", {
    method: "POST",
    requestId: `shop-create-${order.id}`,
    body: {
      intent: "CAPTURE",
      purchase_units: [
        {
          reference_id: order.number,
          custom_id: order.number,
          invoice_id: order.number,
          description: `Konglomerat Shop ${order.number}`.slice(0, 127),
          amount: {
            ...money(order.totalCents),
            breakdown: {
              item_total: money(order.totalCents + order.discountCents),
              ...(order.discountCents > 0 ? { discount: money(order.discountCents) } : {}),
            },
          },
          items,
        },
      ],
      payment_source: {
        paypal: {
          experience_context: {
            brand_name: "Konglomerat e.V.",
            locale: "de-DE",
            shipping_preference: "NO_SHIPPING",
            user_action: "PAY_NOW",
            return_url: `${siteUrl}/shop/bestellung/${order.publicToken}?paypal=return`,
            cancel_url: `${siteUrl}/shop/kasse?paypal=abgebrochen&bestellung=${order.publicToken}`,
          },
        },
      },
    },
  });

  if (!result.ok || !result.data?.id) {
    throw new Error(
      `PayPal-Bestellung konnte nicht angelegt werden (HTTP ${result.status}): ${result.raw.slice(0, 300)}`,
    );
  }
  const approveUrl = result.data.links?.find(
    (link) => link.rel === "payer-action" || link.rel === "approve",
  )?.href;
  if (!approveUrl) {
    throw new Error("PayPal hat keinen Link zum Bezahlen zurückgegeben.");
  }
  return { paypalOrderId: result.data.id, approveUrl };
};

export type PaypalCaptureResult =
  | { status: "completed"; captureId: string; amountCents: number }
  | { status: "pending"; captureId: string }
  | { status: "not_approved" }
  | { status: "failed"; message: string };

type PaypalCapture = NonNullable<
  NonNullable<NonNullable<PaypalOrder["purchase_units"]>[number]["payments"]>["captures"]
>[number];

const describeCapture = (capture: PaypalCapture): PaypalCaptureResult => {
  if (capture.status === "COMPLETED") {
    return {
      status: "completed",
      captureId: capture.id,
      amountCents: Math.round(Number(capture.amount?.value ?? "0") * 100),
    };
  }
  if (capture.status === "PENDING") return { status: "pending", captureId: capture.id };
  return { status: "failed", message: `PayPal-Status ${capture.status}` };
};

/** Das Capture einer PayPal-Order, falls es eins gibt: abgeschlossen vor offen vor dem Rest. */
export const findPaypalCapture = (order: PaypalOrder | null): PaypalCaptureResult | null => {
  const captures = order?.purchase_units?.flatMap((unit) => unit.payments?.captures ?? []) ?? [];
  const capture =
    captures.find((entry) => entry.status === "COMPLETED") ??
    captures.find((entry) => entry.status === "PENDING") ??
    captures[0];
  return capture ? describeCapture(capture) : null;
};

/** Liest eine PayPal-Order; null, wenn PayPal sie nicht (mehr) kennt. */
export const getPaypalOrder = async (paypalOrderId: string) => {
  const result = await paypalFetch<PaypalOrder>(
    `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`,
    { method: "GET" },
  );
  if (result.status === 404) return null;
  if (!result.ok) {
    throw new Error(`PayPal-Bestellung nicht lesbar (HTTP ${result.status}).`);
  }
  return result.data;
};

/**
 * Zieht das Geld ein. Nur für Orders im Status APPROVED aufrufen —
 * settlePaypalOrder prüft das vorher.
 */
const capturePaypalOrder = async (paypalOrderId: string): Promise<PaypalCaptureResult> => {
  const result = await paypalFetch<PaypalOrder & { details?: Array<{ issue?: string }> }>(
    `/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`,
    { method: "POST", body: {}, requestId: `shop-capture-${paypalOrderId}` },
  );
  if (result.ok) return findPaypalCapture(result.data) ?? { status: "not_approved" };

  const issue = result.data?.details?.[0]?.issue;
  if (issue === "ORDER_ALREADY_CAPTURED") {
    return findPaypalCapture(await getPaypalOrder(paypalOrderId)) ?? { status: "not_approved" };
  }
  if (issue === "ORDER_NOT_APPROVED" || issue === "PAYER_ACTION_REQUIRED") {
    return { status: "not_approved" };
  }
  if (issue === "INSTRUMENT_DECLINED") {
    return { status: "failed", message: "Die Zahlungsquelle wurde von PayPal abgelehnt." };
  }
  return {
    status: "failed",
    message: `PayPal-Capture fehlgeschlagen (HTTP ${result.status}${issue ? `, ${issue}` : ""}).`,
  };
};

/**
 * Bringt eine PayPal-Order zum Abschluss. Mehrfach aufrufbar: Zuerst liest
 * sie die Order bei PayPal und nimmt ein vorhandenes Capture (zweiter Tab,
 * Webhook war schneller, PayPal hat eine geprüfte Zahlung inzwischen
 * freigegeben). Nur eine freigegebene Order ohne Capture wird eingezogen.
 *
 * Wichtig, weil PayPal auf denselben PayPal-Request-Id sechs Stunden lang die
 * erste Antwort wiederholt: Ein zweiter Capture-Aufruf nach „pending“ bekäme
 * immer wieder „pending“, auch wenn die Zahlung längst durch ist.
 */
export const settlePaypalOrder = async (paypalOrderId: string): Promise<PaypalCaptureResult> => {
  const order = await getPaypalOrder(paypalOrderId);
  if (!order) return { status: "not_approved" };
  const existing = findPaypalCapture(order);
  if (existing) return existing;
  if (order.status === "APPROVED") return capturePaypalOrder(paypalOrderId);
  return { status: "not_approved" };
};

/** Prüft die Signatur eines Webhooks bei PayPal (verify-webhook-signature). */
export const verifyPaypalWebhook = async (
  headers: Headers,
  rawBody: string,
): Promise<boolean> => {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID?.trim();
  if (!webhookId) return false;
  let event: unknown;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return false;
  }
  const result = await paypalFetch<{ verification_status?: string }>(
    "/v1/notifications/verify-webhook-signature",
    {
      method: "POST",
      body: {
        auth_algo: headers.get("paypal-auth-algo"),
        cert_url: headers.get("paypal-cert-url"),
        transmission_id: headers.get("paypal-transmission-id"),
        transmission_sig: headers.get("paypal-transmission-sig"),
        transmission_time: headers.get("paypal-transmission-time"),
        webhook_id: webhookId,
        webhook_event: event,
      },
    },
  );
  return result.ok && result.data?.verification_status === "SUCCESS";
};
