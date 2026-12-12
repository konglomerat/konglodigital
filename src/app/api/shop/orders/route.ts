// Bestellung aus der Shop-Kasse. Öffentlich — Kundschaft braucht kein Konto.
// Der Warenkorb wird mit frischen CMS-Daten nachgerechnet; Preise aus dem
// Browser zählen nicht.
//
// Vorkasse: Bestellung speichern, Campai-Rechnung sofort anlegen (ihr
// Verwendungszweck steht auf der Bestätigungsseite),
// Mail im Hintergrund. PayPal: Bestellung speichern, PayPal-Order anlegen
// und die Kundschaft dorthin weiterleiten.
import { after, NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { mailOrderConfirmation, mailShopTeam } from "@/lib/shop/mails";
import {
  applyCoupon,
  describeOrderForTeam,
  orderUrl,
  priceCart,
  readCartLines,
  readCheckoutInput,
  siteUrl,
  syncOrderToCampai,
  validateCheckout,
  type CheckoutErrors,
} from "@/lib/shop/orders";
import { createPaypalOrder, isPaypalConfigured } from "@/lib/shop/paypal";
import { historyEntry, insertOrder, OrderConflictError, updateOrder } from "@/lib/shop/store";

export const dynamic = "force-dynamic";

export type ShopOrderRequest = {
  checkout: Record<string, unknown>;
  cart: unknown;
  /** Honeypot: bleibt bei Menschen leer. */
  website?: string;
};

export type ShopOrderResponse =
  | { ok: true; redirect: string }
  | { ok: false; error: string; fieldErrors?: CheckoutErrors };

const fail = (status: number, error: string, fieldErrors?: CheckoutErrors) =>
  NextResponse.json<ShopOrderResponse>({ ok: false, error, fieldErrors }, { status });

export const POST = async (request: NextRequest) => {
  const body = (await request.json().catch(() => null)) as ShopOrderRequest | null;
  if (!body || typeof body.checkout !== "object" || body.checkout === null) {
    return fail(400, "Ungültige Anfrage.");
  }
  if (body.website) {
    // Bots bekommen eine Antwort, die nach Erfolg aussieht.
    return NextResponse.json<ShopOrderResponse>({ ok: true, redirect: "/shop" });
  }

  const input = readCheckoutInput(body.checkout);
  const fieldErrors = validateCheckout(input);
  if (Object.keys(fieldErrors).length > 0) {
    return fail(422, "Bitte prüfe die markierten Felder.", fieldErrors);
  }
  if (input.paymentMethod === "paypal" && !isPaypalConfigured()) {
    return fail(503, "PayPal ist gerade nicht verfügbar. Bitte wähle Vorkasse.");
  }

  let priced;
  try {
    priced = await priceCart(readCartLines(body.cart));
  } catch (error) {
    console.error("[shop] Produkte nicht ladbar", error);
    return fail(503, "Die Produkte konnten gerade nicht geladen werden. Bitte versuche es gleich noch einmal.");
  }
  if (!priced.ok) {
    return fail(409, priced.error, { cart: priced.error });
  }

  let coupon;
  try {
    coupon = await applyCoupon(input.couponCode, priced.totalCents);
  } catch (error) {
    console.error("[shop] Gutschein nicht prüfbar", error);
    return fail(503, "Der Gutschein konnte gerade nicht geprüft werden. Bitte versuche es gleich noch einmal.");
  }
  if (!coupon.ok) {
    return fail(409, coupon.error, { couponCode: coupon.error });
  }

  let order;
  try {
    order = await insertOrder({
      paymentMethod: input.paymentMethod,
      customerType: input.customerType,
      companyName: input.customerType === "company" ? input.companyName : null,
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      phone: input.phone || null,
      addressLine: input.addressLine,
      zip: input.zip,
      city: input.city,
      items: priced.items,
      couponCode: coupon.couponCode,
      discountCents: coupon.discountCents,
      totalCents: coupon.totalCents,
    }, priced.stock);
  } catch (error) {
    // Eine parallele Bestellung hat das letzte Stück oder die letzte
    // Einlösung des Gutscheins bekommen.
    if (error instanceof OrderConflictError) {
      return error.kind === "coupon"
        ? fail(409, error.message, { couponCode: error.message })
        : fail(409, error.message, { cart: error.message });
    }
    console.error("[shop] Bestellung nicht gespeichert", error);
    return fail(502, "Die Bestellung konnte nicht gespeichert werden. Bitte versuche es später noch einmal.");
  }

  if (input.paymentMethod === "paypal") {
    try {
      const { paypalOrderId, approveUrl } = await createPaypalOrder(order, siteUrl());
      await updateOrder(
        order.id,
        { paypalOrderId },
        { history: historyEntry("Weiter zu PayPal") },
      );
      return NextResponse.json<ShopOrderResponse>({ ok: true, redirect: approveUrl });
    } catch (error) {
      console.error(`[shop] PayPal-Order für ${order.number} fehlgeschlagen`, error);
      await updateOrder(
        order.id,
        { status: "cancelled", lastError: error instanceof Error ? error.message.slice(0, 500) : "PayPal" },
        { history: historyEntry("PayPal nicht erreichbar, Bestellung verworfen") },
      ).catch(() => null);
      return fail(502, "PayPal ist gerade nicht erreichbar. Bitte versuche es gleich noch einmal oder wähle Vorkasse.");
    }
  }

  // Vorkasse: Rechnung gleich anlegen, damit der Verwendungszweck von der
  // Campai-Rechnung angezeigt werden kann. Scheitert Campai, gilt die
  // Bestellnummer; die Verwaltung legt die Rechnung nach.
  const synced = await syncOrderToCampai(order);
  after(async () => {
    await mailOrderConfirmation(synced, orderUrl(synced)).catch((error) =>
      console.error(`[shop] Bestätigung ${synced.number} nicht verschickt`, error),
    );
    await mailShopTeam(
      `Shop: neue Bestellung ${synced.number} (Vorkasse)`,
      describeOrderForTeam(synced),
    ).catch(() => null);
  });

  return NextResponse.json<ShopOrderResponse>({
    ok: true,
    redirect: `/shop/bestellung/${synced.publicToken}`,
  });
};
