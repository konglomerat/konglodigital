// Prüft einen Gutscheincode an der Kasse gegen den Warenkorb und nennt den
// Rabatt. Verbindlich ist erst die Bestellung: /api/shop/orders rechnet alles
// noch einmal nach. Gegen Durchprobieren gibt es ein schlichtes Limit je IP.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { applyCoupon, priceCart, readCartLines } from "@/lib/shop/orders";

export const dynamic = "force-dynamic";

export type ShopCouponCheckResponse =
  | { ok: true; code: string; discountCents: number; subtotalCents: number; totalCents: number }
  | { ok: false; error: string };

const WINDOW_MS = 10 * 60_000;
const MAX_CHECKS_PER_WINDOW = 20;

declare global {
  var __shopCouponCheckLimits: Map<string, { count: number; expiresAt: number }> | undefined;
}

const limits =
  globalThis.__shopCouponCheckLimits ?? new Map<string, { count: number; expiresAt: number }>();
globalThis.__shopCouponCheckLimits = limits;

const isLimited = (key: string) => {
  const now = Date.now();
  const current = limits.get(key);
  if (!current || current.expiresAt <= now) {
    if (limits.size > 5000) limits.clear();
    limits.set(key, { count: 1, expiresAt: now + WINDOW_MS });
    return false;
  }
  current.count += 1;
  return current.count > MAX_CHECKS_PER_WINDOW;
};

const fail = (status: number, error: string) =>
  NextResponse.json<ShopCouponCheckResponse>({ ok: false, error }, { status });

export const POST = async (request: NextRequest) => {
  const client =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";
  if (isLimited(client)) {
    return fail(429, "Zu viele Versuche. Bitte warte ein paar Minuten.");
  }

  const body = (await request.json().catch(() => null)) as { code?: unknown; cart?: unknown } | null;
  const code = typeof body?.code === "string" ? body.code : "";
  if (!code.trim()) return fail(400, "Bitte gib einen Gutscheincode ein.");

  try {
    const priced = await priceCart(readCartLines(body?.cart));
    if (!priced.ok) return fail(409, priced.error);
    const coupon = await applyCoupon(code, priced.totalCents);
    if (!coupon.ok) return fail(422, coupon.error);
    if (!coupon.couponCode) return fail(400, "Bitte gib einen Gutscheincode ein.");
    return NextResponse.json<ShopCouponCheckResponse>({
      ok: true,
      code: coupon.couponCode,
      discountCents: coupon.discountCents,
      subtotalCents: priced.totalCents,
      totalCents: coupon.totalCents,
    });
  } catch (error) {
    console.error("[shop] Gutschein-Prüfung fehlgeschlagen", error);
    return fail(503, "Der Gutschein konnte gerade nicht geprüft werden.");
  }
};
