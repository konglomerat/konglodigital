// Gutscheine anlegen (Shop-Verwaltung). Die Liste lädt die Seite selbst.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { COUPON_CODE_PATTERN, normalizeCouponCode } from "@/lib/shop/coupons";
import { DuplicateCouponError, insertCoupon } from "@/lib/shop/store";
import type { ShopCoupon } from "@/lib/shop/types";

import { authorizeShop } from "../auth";

export const dynamic = "force-dynamic";

export type ShopCouponCreateRequest = {
  code: string;
  kind: "percent" | "amount";
  /** percent: ganze Prozent, amount: Cent. */
  value: number;
  /** YYYY-MM-DD, gilt ab 0:00 Uhr Berliner Zeit. */
  validFrom?: string;
  /** YYYY-MM-DD, gilt bis 24:00 Uhr Berliner Zeit. */
  validUntil?: string;
  maxRedemptions?: number | null;
  minOrderCents?: number | null;
  note?: string;
};

export type ShopCouponResponse =
  | { ok: true; coupon: ShopCoupon }
  | { ok: false; error: string };

const fail = (status: number, error: string) =>
  NextResponse.json<ShopCouponResponse>({ ok: false, error }, { status });

/** Mitternacht eines Kalendertags in Berlin als ISO-Zeitpunkt. */
const berlinMidnight = (day: string, addDays = 0) => {
  const [year, month, date] = day.split("-").map(Number);
  const utc = Date.UTC(year, month - 1, date + addDays);
  const offset = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Berlin",
    timeZoneName: "longOffset",
  })
    .formatToParts(new Date(utc + 12 * 3_600_000))
    .find((part) => part.type === "timeZoneName")?.value;
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(offset ?? "");
  const minutes = match ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  return new Date(utc - minutes * 60_000).toISOString();
};

const isDay = (value: unknown): value is string =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

const positiveInt = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;

export const POST = async (request: NextRequest) => {
  const auth = await authorizeShop(request);
  if ("response" in auth) return auth.response;

  const body = (await request.json().catch(() => null)) as Partial<ShopCouponCreateRequest> | null;
  if (!body) return fail(400, "Ungültige Anfrage.");

  const code = normalizeCouponCode(body.code);
  if (!COUPON_CODE_PATTERN.test(code)) {
    return fail(422, "Der Code braucht 3–40 Zeichen: Buchstaben, Ziffern, - oder _.");
  }
  const kind = body.kind === "amount" ? "amount" : "percent";
  const value = positiveInt(body.value);
  if (!value) return fail(422, "Bitte gib einen Rabatt an.");
  if (kind === "percent" && value > 99) {
    return fail(422, "Höchstens 99 % – ein Restbetrag muss bezahlt werden.");
  }
  const validFrom = body.validFrom ? (isDay(body.validFrom) ? berlinMidnight(body.validFrom) : undefined) : null;
  const validUntil = body.validUntil ? (isDay(body.validUntil) ? berlinMidnight(body.validUntil, 1) : undefined) : null;
  if (validFrom === undefined || validUntil === undefined) return fail(422, "Ungültiges Datum.");
  if (validFrom && validUntil && validUntil <= validFrom) {
    return fail(422, "„Gültig bis“ liegt vor „Gültig ab“.");
  }

  try {
    const coupon = await insertCoupon({
      code,
      kind,
      value,
      validFrom,
      validUntil,
      maxRedemptions: positiveInt(body.maxRedemptions),
      minOrderCents: positiveInt(body.minOrderCents),
      note: typeof body.note === "string" && body.note.trim() ? body.note.trim().slice(0, 300) : null,
      createdBy: auth.actor,
    });
    return NextResponse.json<ShopCouponResponse>({ ok: true, coupon });
  } catch (error) {
    if (error instanceof DuplicateCouponError) {
      return fail(409, `Den Code ${code} gibt es schon.`);
    }
    console.error("[shop] Gutschein nicht gespeichert", error);
    return fail(502, "Der Gutschein konnte nicht gespeichert werden.");
  }
};
