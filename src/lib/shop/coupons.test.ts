import { describe, expect, it } from "vitest";

import { computeDiscount, evaluateCoupon, normalizeCouponCode } from "./coupons";
import type { ShopCoupon } from "./types";

const coupon = (patch: Partial<ShopCoupon> = {}): ShopCoupon => ({
  id: "c1",
  code: "WINTER",
  kind: "percent",
  value: 10,
  active: true,
  validFrom: null,
  validUntil: null,
  maxRedemptions: null,
  minOrderCents: null,
  note: null,
  createdBy: null,
  createdAt: "2026-12-01T00:00:00Z",
  redemptions: 0,
  ...patch,
});

describe("normalizeCouponCode", () => {
  it("schreibt groß und entfernt Leerzeichen", () => {
    expect(normalizeCouponCode(" winter 25 ")).toBe("WINTER25");
    expect(normalizeCouponCode(42)).toBe("");
  });
});

describe("computeDiscount", () => {
  it("rechnet Prozent auf ganze Cent", () => {
    expect(computeDiscount({ kind: "percent", value: 15 }, 4999)).toBe(750);
  });
  it("lässt mindestens 1 € übrig", () => {
    expect(computeDiscount({ kind: "amount", value: 5000 }, 3000)).toBe(2900);
    expect(computeDiscount({ kind: "amount", value: 500 }, 80)).toBe(0);
  });
});

describe("evaluateCoupon", () => {
  const now = new Date("2026-12-10T12:00:00Z");
  it("kennt fehlende und deaktivierte Codes nicht", () => {
    expect(evaluateCoupon(null, 5000, now).ok).toBe(false);
    expect(evaluateCoupon(coupon({ active: false }), 5000, now).ok).toBe(false);
  });
  it("prüft Zeitraum, Kontingent und Mindestwert", () => {
    expect(evaluateCoupon(coupon({ validFrom: "2026-12-11T00:00:00Z" }), 5000, now)).toMatchObject({ ok: false });
    expect(evaluateCoupon(coupon({ validUntil: "2026-12-10T00:00:00Z" }), 5000, now)).toMatchObject({ ok: false });
    expect(evaluateCoupon(coupon({ maxRedemptions: 2, redemptions: 2 }), 5000, now)).toMatchObject({ ok: false });
    expect(evaluateCoupon(coupon({ minOrderCents: 6000 }), 5000, now)).toMatchObject({ ok: false });
  });
  it("gibt den Rabatt zurück", () => {
    expect(evaluateCoupon(coupon({ maxRedemptions: 3, redemptions: 2 }), 5000, now)).toEqual({
      ok: true,
      discountCents: 500,
    });
  });
});
