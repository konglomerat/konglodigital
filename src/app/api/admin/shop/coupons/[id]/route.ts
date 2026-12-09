// Gutschein aktivieren/deaktivieren oder löschen (nur, solange unbenutzt).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { deleteCoupon, setCouponActive } from "@/lib/shop/store";

import { authorizeShop } from "../../auth";
import type { ShopCouponResponse } from "../route";

export const dynamic = "force-dynamic";

export type ShopCouponDeleteResponse = { ok: true } | { ok: false; error: string };

export const PATCH = async (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  const auth = await authorizeShop(request);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const body = (await request.json().catch(() => null)) as { active?: unknown } | null;
  if (typeof body?.active !== "boolean") {
    return NextResponse.json<ShopCouponResponse>({ ok: false, error: "Ungültige Anfrage." }, { status: 400 });
  }
  try {
    const coupon = await setCouponActive(id, body.active);
    if (!coupon) {
      return NextResponse.json<ShopCouponResponse>({ ok: false, error: "Gutschein nicht gefunden." }, { status: 404 });
    }
    return NextResponse.json<ShopCouponResponse>({ ok: true, coupon });
  } catch (error) {
    console.error("[shop] Gutschein nicht geändert", error);
    return NextResponse.json<ShopCouponResponse>({ ok: false, error: "Das hat nicht geklappt." }, { status: 502 });
  }
};

export const DELETE = async (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  const auth = await authorizeShop(request);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  try {
    const result = await deleteCoupon(id);
    if (result === "used") {
      return NextResponse.json<ShopCouponDeleteResponse>(
        { ok: false, error: "Der Gutschein steckt schon in Bestellungen. Deaktiviere ihn stattdessen." },
        { status: 409 },
      );
    }
    return NextResponse.json<ShopCouponDeleteResponse>({ ok: true });
  } catch (error) {
    console.error("[shop] Gutschein nicht gelöscht", error);
    return NextResponse.json<ShopCouponDeleteResponse>({ ok: false, error: "Das hat nicht geklappt." }, { status: 502 });
  }
};
