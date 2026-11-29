// Rückkehr von PayPal: Die Bestätigungsseite ruft das auf, sobald sie mit
// ?paypal=return geöffnet wird. Wer den Token kennt, kann nur die eigene
// Bestellung einziehen lassen — und das ist idempotent.
import { after, NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { completePaypalOrder } from "@/lib/shop/orders";
import { getOrderByToken } from "@/lib/shop/store";

export const dynamic = "force-dynamic";

export type ShopCaptureResponse =
  | { ok: true; status: "paid" | "pending" }
  | { ok: false; status: "not_approved" | "failed" | "not_found"; error: string };

export const POST = async (
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) => {
  const { token } = await params;
  const order = await getOrderByToken(token).catch(() => null);
  if (!order || order.paymentMethod !== "paypal") {
    return NextResponse.json<ShopCaptureResponse>(
      { ok: false, status: "not_found", error: "Bestellung nicht gefunden." },
      { status: 404 },
    );
  }

  try {
    const result = await completePaypalOrder(order, (task) => after(task));
    if (result.status === "paid" || result.status === "pending") {
      return NextResponse.json<ShopCaptureResponse>({ ok: true, status: result.status });
    }
    if (result.status === "not_approved") {
      return NextResponse.json<ShopCaptureResponse>(
        {
          ok: false,
          status: "not_approved",
          error: "Die Zahlung wurde bei PayPal nicht abgeschlossen.",
        },
        { status: 409 },
      );
    }
    return NextResponse.json<ShopCaptureResponse>(
      { ok: false, status: "failed", error: result.message },
      { status: 402 },
    );
  } catch (error) {
    console.error(`[shop] Capture ${order.number} fehlgeschlagen`, error);
    return NextResponse.json<ShopCaptureResponse>(
      {
        ok: false,
        status: "failed",
        error: "PayPal war gerade nicht erreichbar. Lade die Seite gleich noch einmal.",
      },
      { status: 502 },
    );
  }
};
