// Aktionen der Shop-Verwaltung an einer Bestellung.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { loadShopInvoiceAmountLeft } from "@/lib/shop/campai";
import { mailReadyForPickup } from "@/lib/shop/mails";
import { mailMissingInvoice, mailPaidOrder, orderUrl, syncOrderToCampai } from "@/lib/shop/orders";
import { getOrder, historyEntry, updateOrder } from "@/lib/shop/store";
import type { ShopOrder } from "@/lib/shop/types";
import { requestWaitlistCheck } from "@/lib/shop/waitlist";

import { authorizeShop } from "../../auth";

export const dynamic = "force-dynamic";

export type ShopAdminAction =
  | { action: "check-payment" }
  | { action: "mark-paid" }
  | { action: "ready"; note?: string }
  | { action: "picked-up" }
  | { action: "cancel" }
  | { action: "retry-campai" };

export type ShopAdminActionResponse =
  | { ok: true; order: ShopOrder; message?: string }
  | { ok: false; error: string };

const fail = (status: number, error: string) =>
  NextResponse.json<ShopAdminActionResponse>({ ok: false, error }, { status });

export const POST = async (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) => {
  const auth = await authorizeShop(request);
  if ("response" in auth) return auth.response;

  const { id } = await params;
  const body = (await request.json().catch(() => null)) as ShopAdminAction | null;
  const order = await getOrder(id).catch(() => null);
  if (!order) return fail(404, "Bestellung nicht gefunden.");
  if (!body?.action) return fail(400, "Keine Aktion angegeben.");

  const done = (next: ShopOrder | null, message?: string) =>
    next
      ? NextResponse.json<ShopAdminActionResponse>({ ok: true, order: next, message })
      : fail(409, "Die Bestellung hat sich inzwischen geändert. Bitte neu laden.");

  try {
    switch (body.action) {
      case "check-payment": {
        if (!order.campai.invoiceId) return fail(409, "Zu dieser Bestellung gibt es noch keine Campai-Rechnung.");
        const left = await loadShopInvoiceAmountLeft(order.campai.invoiceId);
        if (left === null) {
          return done(order, "Campai liefert keinen offenen Betrag.");
        }
        if (left > 0) return done(order, `In Campai sind noch ${(left / 100).toFixed(2)} € offen.`);
        const paid = await updateOrder(
          order.id,
          { status: "paid", paidAt: new Date().toISOString() },
          { history: historyEntry("Zahlung in Campai geprüft: bezahlt", auth.actor), onlyIfStatus: ["awaiting_payment"] },
        );
        if (!paid) return done(await getOrder(order.id), "Bezahlt.");
        const mailed = await mailPaidOrder(paid);
        return done(mailed, mailed.campai.invoiceMailedAt ? "Bezahlt, Rechnung verschickt." : "Bezahlt.");
      }
      case "mark-paid": {
        // PayPal-Zahlungen kommen über Capture und Webhook; von Hand gäbe es
        // weder Capture-ID noch Campai-Buchung.
        if (order.paymentMethod !== "vorkasse") {
          return fail(409, "PayPal-Bestellungen werden über PayPal als bezahlt markiert, nicht von Hand.");
        }
        const paid = await updateOrder(
          order.id,
          { status: "paid", paidAt: new Date().toISOString() },
          { history: historyEntry("Von Hand als bezahlt markiert", auth.actor), onlyIfStatus: ["awaiting_payment"] },
        );
        return done(paid ? await mailPaidOrder(paid) : null);
      }
      case "ready": {
        const ready = await updateOrder(
          order.id,
          { status: "ready" },
          { history: historyEntry("Abholbereit", auth.actor), onlyIfStatus: ["paid"] },
        );
        if (!ready) return done(null);
        const note = typeof body.note === "string" ? body.note.slice(0, 1000) : "";
        try {
          await mailReadyForPickup(ready, orderUrl(ready), note);
        } catch (error) {
          console.error(`[shop] Abholmail ${ready.number} nicht verschickt`, error);
          return done(ready, "Status gesetzt, aber die Mail ging nicht raus.");
        }
        return done(ready, "Abholmail verschickt.");
      }
      case "picked-up":
        return done(
          await updateOrder(
            order.id,
            { status: "picked_up" },
            { history: historyEntry("Abgeholt", auth.actor), onlyIfStatus: ["paid", "ready"] },
          ),
        );
      case "cancel": {
        const cancelled = await updateOrder(
          order.id,
          { status: "cancelled" },
          {
            history: historyEntry("Storniert", auth.actor),
            onlyIfStatus: ["awaiting_payment", "paid", "ready", "expired"],
          },
        );
        // Der frei gewordene Bestand kann ein Produkt wieder bestellbar machen.
        requestWaitlistCheck();
        return done(
          cancelled,
          order.campai.invoiceId
            ? "Storniert. Die Campai-Rechnung (und ggf. eine Erstattung) bitte in Campai stornieren."
            : "Storniert.",
        );
      }
      case "retry-campai": {
        let synced = await syncOrderToCampai(order);
        const invoiceWasMailed = Boolean(synced.campai.invoiceMailedAt);
        if (!synced.lastError) synced = await mailMissingInvoice(synced);
        if (synced.lastError) return done(synced, synced.lastError);
        return done(
          synced,
          !invoiceWasMailed && synced.campai.invoiceMailedAt
            ? "Rechnung verschickt."
            : "Campai ist auf dem Stand.",
        );
      }
      default:
        return fail(400, "Unbekannte Aktion.");
    }
  } catch (error) {
    console.error(`[shop] Aktion ${body.action} an ${order.number} fehlgeschlagen`, error);
    return fail(500, error instanceof Error ? error.message : "Das hat nicht geklappt.");
  }
};
