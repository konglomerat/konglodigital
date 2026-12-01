// „Alle benachrichtigen“: verschickt die Wartelisten-Mails eines Produkts
// sofort, statt auf den automatischen Versand zu warten (lib/shop/waitlist).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { loadShopProductsFresh } from "@/lib/shop/products";
import { isPurchasable } from "@/lib/shop/types";
import { notifyWaitlist } from "@/lib/shop/waitlist";
import { isSmtpConfigured } from "@/lib/smtp-mail";

import { authorizeShop } from "../../auth";

export const dynamic = "force-dynamic";

export type ShopWaitlistNotifyResponse =
  | { ok: true; sent: number; failed: number }
  | { ok: false; error: string };

export const POST = async (request: NextRequest) => {
  const auth = await authorizeShop(request);
  if ("response" in auth) return auth.response;

  const body = (await request.json().catch(() => null)) as { productId?: string } | null;
  if (!body?.productId) {
    return NextResponse.json<ShopWaitlistNotifyResponse>({ ok: false, error: "Kein Produkt angegeben." }, { status: 400 });
  }

  const product = (await loadShopProductsFresh()).find((item) => item.id === body.productId);
  if (!product) {
    return NextResponse.json<ShopWaitlistNotifyResponse>({ ok: false, error: "Produkt nicht gefunden." }, { status: 404 });
  }
  if (!isPurchasable(product)) {
    return NextResponse.json<ShopWaitlistNotifyResponse>(
      { ok: false, error: "Das Produkt ist im CMS noch nicht verfügbar (Status, Preis oder Bestand)." },
      { status: 409 },
    );
  }

  if (!isSmtpConfigured()) {
    return NextResponse.json<ShopWaitlistNotifyResponse>(
      { ok: false, error: "Der Mailversand ist hier nicht eingerichtet (SMTP-Einstellungen fehlen)." },
      { status: 503 },
    );
  }

  return NextResponse.json<ShopWaitlistNotifyResponse>({ ok: true, ...(await notifyWaitlist(product)) });
};
