// Campai-Webhook (Mehr → Entwickler → Webhooks, Ereignis postings.created).
// Campai kennt kein Ereignis „Rechnung bezahlt“; eine neue Buchung ist der
// Anstoß, offene Vorkasse-Bestellungen gegen ihre Rechnungen zu prüfen.
// Signatur: X-Signature = Base64(HMAC-SHA512(Roh-Body, Signature-Key)).
import { createHmac, timingSafeEqual } from "node:crypto";

import { after, NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { reconcileVorkasseOrders } from "@/lib/shop/orders";

export const dynamic = "force-dynamic";

const isValidSignature = (rawBody: string, signature: string | null) => {
  const secret = process.env.CAMPAI_WEBHOOK_SECRET?.trim();
  if (!secret || !signature) return false;
  const expected = createHmac("sha512", secret).update(rawBody, "utf8").digest();
  let received: Buffer;
  try {
    received = Buffer.from(signature.trim(), "base64");
  } catch {
    return false;
  }
  return received.length === expected.length && timingSafeEqual(received, expected);
};

export const POST = async (request: NextRequest) => {
  const rawBody = await request.text();
  if (!isValidSignature(rawBody, request.headers.get("x-signature"))) {
    return NextResponse.json({ error: "Signatur ungültig." }, { status: 401 });
  }

  let event: { event?: string } | null = null;
  try {
    event = JSON.parse(rawBody) as { event?: string };
  } catch {
    return NextResponse.json({ error: "Kein JSON." }, { status: 400 });
  }

  if (event?.event === "postings.created" || event?.event === "postings.updated") {
    // Campai wartet höchstens 10 s auf die Antwort; der Abgleich läuft danach.
    after(() =>
      reconcileVorkasseOrders().catch((error) =>
        console.error("[shop] Vorkasse-Abgleich fehlgeschlagen", error),
      ),
    );
  }
  return new NextResponse(null, { status: 204 });
};
