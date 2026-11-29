// „Alle benachrichtigen“: schreibt jeder Person auf der Warteliste eines
// Produkts genau eine Mail, sobald es erhältlich ist.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { mailWaitlistAvailable } from "@/lib/shop/mails";
import { siteUrl } from "@/lib/shop/orders";
import { loadShopProductsFresh } from "@/lib/shop/products";
import { listPendingWaitlistForProduct, markWaitlistNotified } from "@/lib/shop/store";
import { isPurchasable } from "@/lib/shop/types";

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

  const entries = await listPendingWaitlistForProduct(product.id);
  const productUrl = `${siteUrl()}/shop/${product.slug}`;
  let sent = 0;
  let failed = 0;
  for (const entry of entries) {
    try {
      await mailWaitlistAvailable(
        entry,
        product,
        productUrl,
        `${siteUrl()}/shop/warteliste/austragen/${entry.unsubscribeToken}`,
      );
      await markWaitlistNotified(entry.id);
      sent += 1;
    } catch (error) {
      failed += 1;
      console.error(`[shop] Warteliste-Mail an ${entry.id} fehlgeschlagen`, error);
    }
  }
  return NextResponse.json<ShopWaitlistNotifyResponse>({ ok: true, sent, failed });
};
