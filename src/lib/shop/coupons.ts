// Gutscheincodes: Schreibweise, Rabatt und Gültigkeit. Ohne Datenbank, damit
// Server, Verwaltung und Tests dieselben Regeln nutzen.
import { formatEuro } from "./format";
import type { ShopCoupon, ShopCouponKind } from "./types";

/** So viel bleibt mindestens zu zahlen: PayPal und Campai brauchen einen Betrag. */
export const MIN_PAYABLE_CENTS = 100;

export const COUPON_CODE_PATTERN = /^[A-Z0-9_-]{3,40}$/;

/** „ sommer 25 “ → „SOMMER25“ */
export const normalizeCouponCode = (value: unknown) =>
  typeof value === "string" ? value.toUpperCase().replace(/\s+/g, "").slice(0, 40) : "";

export const describeCoupon = (coupon: Pick<ShopCoupon, "kind" | "value">) =>
  coupon.kind === "percent" ? `${coupon.value} %` : formatEuro(coupon.value);

/**
 * Rabatt in Cent für einen Warenwert. Gedeckelt, sodass mindestens
 * MIN_PAYABLE_CENTS zu zahlen bleiben.
 */
export const computeDiscount = (
  coupon: { kind: ShopCouponKind; value: number },
  subtotalCents: number,
) => {
  const raw =
    coupon.kind === "percent"
      ? Math.round((subtotalCents * coupon.value) / 100)
      : coupon.value;
  return Math.max(0, Math.min(raw, subtotalCents - MIN_PAYABLE_CENTS));
};

export type CouponCheck =
  | { ok: true; discountCents: number }
  | { ok: false; error: string };

/** Prüft einen gefundenen (oder fehlenden) Gutschein gegen den Warenwert. */
export const evaluateCoupon = (
  coupon: ShopCoupon | null,
  subtotalCents: number,
  now = new Date(),
): CouponCheck => {
  if (!coupon || !coupon.active) {
    return { ok: false, error: "Diesen Gutscheincode kennen wir nicht." };
  }
  if (coupon.validFrom && new Date(coupon.validFrom) > now) {
    return { ok: false, error: "Dieser Gutschein gilt noch nicht." };
  }
  if (coupon.validUntil && new Date(coupon.validUntil) < now) {
    return { ok: false, error: "Dieser Gutschein ist abgelaufen." };
  }
  if (coupon.maxRedemptions !== null && coupon.redemptions >= coupon.maxRedemptions) {
    return { ok: false, error: "Dieser Gutschein ist schon aufgebraucht." };
  }
  if (coupon.minOrderCents !== null && subtotalCents < coupon.minOrderCents) {
    return {
      ok: false,
      error: `Dieser Gutschein gilt ab ${formatEuro(coupon.minOrderCents)} Bestellwert.`,
    };
  }
  const discountCents = computeDiscount(coupon, subtotalCents);
  if (discountCents <= 0) {
    return { ok: false, error: "Für diesen Bestellwert bringt der Gutschein nichts." };
  }
  return { ok: true, discountCents };
};
