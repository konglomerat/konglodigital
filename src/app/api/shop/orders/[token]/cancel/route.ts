// Zurück von PayPal ohne Zahlung: abgebrochen (cancel_url) oder Zahlung
// abgelehnt („Zurück zur Kasse“ auf der Bestätigungsseite). Die Kasse ruft
// das mit dem Token aus der URL auf. Storniert die offene PayPal-Bestellung,
// damit Bestand und Gutschein sofort frei sind und ein neuer Versuch klappt.
// Ist bei PayPal doch schon Geld geflossen, wird stattdessen abgeschlossen.
import { after, NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { cancelUnpaidPaypalOrder } from "@/lib/shop/orders";
import { getOrderByToken } from "@/lib/shop/store";
import { requestWaitlistCheck } from "@/lib/shop/waitlist";

export const dynamic = "force-dynamic";

export type ShopCancelResponse =
  | { ok: true; status: "cancelled" | "unchanged" }
  /** Doch bezahlt: Die Kasse leitet auf die Bestätigung weiter. */
  | { ok: true; status: "paid" | "pending"; redirect: string }
  | { ok: false; error: string };

export const POST = async (
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) => {
  const { token } = await params;
  const body = (await request.json().catch(() => null)) as { reason?: string } | null;
  const declined = body?.reason === "abgelehnt";
  const order = await getOrderByToken(token).catch(() => null);
  if (!order || order.paymentMethod !== "paypal") {
    return NextResponse.json<ShopCancelResponse>(
      { ok: false, error: "Bestellung nicht gefunden." },
      { status: 404 },
    );
  }

  try {
    const result = await cancelUnpaidPaypalOrder(
      order,
      declined ? "Zahlung bei PayPal abgelehnt, zurück zur Kasse" : "Bei PayPal abgebrochen",
      (task) => after(task),
    );
    if (result.status === "cancelled") {
      // Der frei gewordene Bestand kann ein Produkt wieder bestellbar machen.
      requestWaitlistCheck();
      return NextResponse.json<ShopCancelResponse>({ ok: true, status: "cancelled" });
    }
    if (result.status === "paid" || result.status === "pending") {
      return NextResponse.json<ShopCancelResponse>({
        ok: true,
        status: result.status,
        redirect: `/shop/bestellung/${result.order.publicToken}`,
      });
    }
    return NextResponse.json<ShopCancelResponse>({ ok: true, status: "unchanged" });
  } catch (error) {
    // PayPal nicht erreichbar: lieber nichts stornieren. Die Reservierung
    // verfällt dann wie bisher nach PAYPAL_RESERVATION_MINUTES.
    console.error(`[shop] Abbruch ${order.number} nicht verarbeitet`, error);
    return NextResponse.json<ShopCancelResponse>(
      { ok: false, error: "PayPal war gerade nicht erreichbar." },
      { status: 502 },
    );
  }
};
