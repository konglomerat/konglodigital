// PayPal-Webhook als Sicherheitsnetz: Schließt jemand nach dem Bezahlen den
// Tab, kommt die Rückleitung nie an. CHECKOUT.ORDER.APPROVED zieht das Geld
// dann selbst ein, PAYMENT.CAPTURE.COMPLETED schließt die Bestellung ab.
// Beides läuft über completePaypalOrder und ist idempotent.
import { after, NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { completePaypalOrder } from "@/lib/shop/orders";
import { verifyPaypalWebhook } from "@/lib/shop/paypal";
import { getOrderByPaypalId } from "@/lib/shop/store";

export const dynamic = "force-dynamic";

type PaypalWebhookEvent = {
  event_type?: string;
  resource?: {
    id?: string;
    supplementary_data?: { related_ids?: { order_id?: string } };
  };
};

export const POST = async (request: NextRequest) => {
  const rawBody = await request.text();
  const verified = await verifyPaypalWebhook(request.headers, rawBody).catch(() => false);
  if (!verified) {
    return NextResponse.json({ error: "Signatur ungültig." }, { status: 401 });
  }

  const event = JSON.parse(rawBody) as PaypalWebhookEvent;
  const paypalOrderId =
    event.event_type === "CHECKOUT.ORDER.APPROVED"
      ? event.resource?.id
      : event.event_type === "PAYMENT.CAPTURE.COMPLETED"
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
    await completePaypalOrder(order, (task) => after(task));
  } catch (error) {
    console.error(`[shop] PayPal-Webhook für ${order.number} fehlgeschlagen`, error);
    // 5xx: PayPal stellt den Webhook später erneut zu.
    return NextResponse.json({ error: "Später erneut versuchen." }, { status: 503 });
  }
  return new NextResponse(null, { status: 204 });
};
