// PayPal-Webhook als Sicherheitsnetz: Schließt jemand nach dem Bezahlen den
// Tab, kommt die Rückleitung nie an. CHECKOUT.ORDER.APPROVED zieht das Geld
// dann selbst ein, PAYMENT.CAPTURE.COMPLETED schließt die Bestellung ab —
// auch dann, wenn PayPal eine Zahlung erst geprüft hat („pending“).
// PAYMENT.CAPTURE.DENIED/DECLINED storniert eine Bestellung, deren geprüfte
// Zahlung PayPal abgelehnt hat. Alles idempotent.
//
// Im PayPal-Dashboard müssen diese vier Ereignisse abonniert sein, und
// PAYPAL_WEBHOOK_ID muss gesetzt sein — sonst wird jeder Webhook abgelehnt.
import { after, NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { completePaypalOrder, failPaypalOrder } from "@/lib/shop/orders";
import { verifyPaypalWebhook, type PaypalCaptureResult } from "@/lib/shop/paypal";
import { getOrderByPaypalId } from "@/lib/shop/store";
import { requestWaitlistCheck } from "@/lib/shop/waitlist";

export const dynamic = "force-dynamic";

type PaypalWebhookEvent = {
  event_type?: string;
  resource?: {
    id?: string;
    status?: string;
    amount?: { value?: string };
    supplementary_data?: { related_ids?: { order_id?: string } };
  };
};

const CAPTURE_EVENTS = new Set([
  "PAYMENT.CAPTURE.COMPLETED",
  "PAYMENT.CAPTURE.DENIED",
  "PAYMENT.CAPTURE.DECLINED",
]);

export const POST = async (request: NextRequest) => {
  const rawBody = await request.text();
  const verified = await verifyPaypalWebhook(request.headers, rawBody).catch(() => false);
  if (!verified) {
    return NextResponse.json({ error: "Signatur ungültig." }, { status: 401 });
  }

  const event = JSON.parse(rawBody) as PaypalWebhookEvent;
  const type = event.event_type ?? "";
  const paypalOrderId =
    type === "CHECKOUT.ORDER.APPROVED"
      ? event.resource?.id
      : CAPTURE_EVENTS.has(type)
        ? event.resource?.supplementary_data?.related_ids?.order_id
        : undefined;
  if (!paypalOrderId) {
    return new NextResponse(null, { status: 204 });
  }

  const order = await getOrderByPaypalId(paypalOrderId).catch(() => null);
  if (!order) {
    return new NextResponse(null, { status: 204 });
  }

  try {
    if (type === "PAYMENT.CAPTURE.DENIED" || type === "PAYMENT.CAPTURE.DECLINED") {
      const cancelled = await failPaypalOrder(order, "PayPal hat die Zahlung abgelehnt.");
      if (cancelled) requestWaitlistCheck();
      return new NextResponse(null, { status: 204 });
    }

    // Die signierte Nachricht trägt das fertige Capture. Ein zweites Capture
    // bei PayPal brächte wegen der Idempotenz nur die alte Antwort zurück.
    const resource = event.resource;
    const knownCapture: PaypalCaptureResult | undefined =
      type === "PAYMENT.CAPTURE.COMPLETED" && resource?.id && resource.status === "COMPLETED"
        ? {
            status: "completed",
            captureId: resource.id,
            amountCents: Math.round(Number(resource.amount?.value ?? "0") * 100),
          }
        : undefined;
    await completePaypalOrder(order, (task) => after(task), knownCapture);
  } catch (error) {
    console.error(`[shop] PayPal-Webhook für ${order.number} fehlgeschlagen`, error);
    // 5xx: PayPal stellt den Webhook später erneut zu.
    return NextResponse.json({ error: "Später erneut versuchen." }, { status: 503 });
  }
  return new NextResponse(null, { status: 204 });
};
