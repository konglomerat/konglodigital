// Warteliste für Produkte, die (noch) nicht erhältlich sind. Öffentlich,
// ohne Double-Opt-in: gespeichert wird nur die Adresse für genau eine
// Benachrichtigung.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { isValidEmail } from "@/lib/shop/format";
import { loadShopProductsFresh } from "@/lib/shop/products";
import { upsertWaitlistEntry } from "@/lib/shop/store";
import { isPurchasable } from "@/lib/shop/types";

export const dynamic = "force-dynamic";

export type ShopWaitlistRequest = {
  productId: string;
  variants: string[];
  email: string;
  website?: string;
};

export type ShopWaitlistResponse =
  | { ok: true; variants: string[] }
  | { ok: false; error: string; field?: "email" | "variants" };

const fail = (status: number, error: string, field?: "email" | "variants") =>
  NextResponse.json<ShopWaitlistResponse>({ ok: false, error, field }, { status });

export const POST = async (request: NextRequest) => {
  const body = (await request.json().catch(() => null)) as ShopWaitlistRequest | null;
  if (!body || typeof body.productId !== "string") {
    return fail(400, "Ungültige Anfrage.");
  }
  if (body.website) {
    return NextResponse.json<ShopWaitlistResponse>({ ok: true, variants: [] });
  }

  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!isValidEmail(email) || email.length > 200) {
    return fail(422, "Bitte gib eine gültige E-Mail an.", "email");
  }

  let product;
  try {
    product = (await loadShopProductsFresh()).find((item) => item.id === body.productId);
  } catch {
    return fail(503, "Gerade klemmt es bei uns. Bitte versuche es gleich noch einmal.");
  }
  if (!product) return fail(404, "Das Produkt gibt es nicht mehr.");
  // Sonst ginge nach jedem Eintragen gleich wieder eine Mail raus.
  if (isPurchasable(product)) {
    return fail(409, "Das Produkt ist jetzt erhältlich. Lade die Seite neu, um es zu bestellen.");
  }

  const allowed = new Set(product.variants.map((variant) => variant.label));
  const variants = Array.isArray(body.variants)
    ? body.variants.filter((value): value is string => typeof value === "string" && allowed.has(value))
    : [];
  if (product.variants.length > 0 && variants.length === 0) {
    return fail(422, "Bitte kreuz mindestens ein Motiv an.", "variants");
  }

  try {
    const entry = await upsertWaitlistEntry({
      productId: product.id,
      productSlug: product.slug,
      productTitle: product.title,
      variants,
      email,
    });
    return NextResponse.json<ShopWaitlistResponse>({ ok: true, variants: entry.variants });
  } catch (error) {
    console.error("[shop] Warteliste nicht gespeichert", error);
    return fail(502, "Das hat nicht geklappt. Bitte versuche es später noch einmal.");
  }
};
