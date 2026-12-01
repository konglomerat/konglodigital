// Shop-Bestellungen und Warteliste in Supabase. Nur mit dem Service-Role-
// Client: Kundschaft hat kein Konto, die Verwaltung prüft die App vorher
// (shop.manage).
import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { PAYPAL_RESERVATION_MINUTES } from "./config";
import type {
  ShopOrder,
  ShopOrderCampai,
  ShopOrderHistoryEntry,
  ShopOrderItem,
  ShopOrderStatus,
  ShopPaymentMethod,
  ShopWaitlistEntry,
} from "./types";

const ORDERS = "shop_orders";
const WAITLIST = "shop_waitlist";

const mapOrder = (row: Record<string, unknown>): ShopOrder => ({
  id: String(row.id),
  number: String(row.number),
  publicToken: String(row.public_token),
  status: row.status as ShopOrderStatus,
  paymentMethod: row.payment_method as ShopPaymentMethod,
  firstName: String(row.first_name),
  lastName: String(row.last_name),
  email: String(row.email),
  phone: (row.phone as string | null) ?? null,
  addressLine: String(row.address_line),
  zip: String(row.zip),
  city: String(row.city),
  items: (row.items as ShopOrderItem[] | null) ?? [],
  totalCents: Number(row.total_cents),
  paypalOrderId: (row.paypal_order_id as string | null) ?? null,
  paypalCaptureId: (row.paypal_capture_id as string | null) ?? null,
  paidAt: (row.paid_at as string | null) ?? null,
  campai: (row.campai as ShopOrderCampai | null) ?? {},
  history: (row.history as ShopOrderHistoryEntry[] | null) ?? [],
  lastError: (row.last_error as string | null) ?? null,
  createdAt: String(row.created_at),
  updatedAt: String(row.updated_at),
});

const mapWaitlist = (row: Record<string, unknown>): ShopWaitlistEntry => ({
  id: String(row.id),
  productId: String(row.product_id),
  productSlug: String(row.product_slug),
  productTitle: String(row.product_title),
  variants: (row.variants as string[] | null) ?? [],
  email: String(row.email),
  unsubscribeToken: String(row.unsubscribe_token),
  notifiedAt: (row.notified_at as string | null) ?? null,
  createdAt: String(row.created_at),
});

export const historyEntry = (
  action: string,
  by = "system",
): ShopOrderHistoryEntry => ({ at: new Date().toISOString(), by, action });

export type NewShopOrder = {
  paymentMethod: ShopPaymentMethod;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  addressLine: string;
  zip: string;
  city: string;
  items: ShopOrderItem[];
  totalCents: number;
};

export const insertOrder = async (order: NewShopOrder) => {
  const { data, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .insert({
      payment_method: order.paymentMethod,
      first_name: order.firstName,
      last_name: order.lastName,
      email: order.email,
      phone: order.phone,
      address_line: order.addressLine,
      zip: order.zip,
      city: order.city,
      items: order.items,
      total_cents: order.totalCents,
      history: [historyEntry("Bestellung eingegangen", order.email)],
    })
    .select("*")
    .single();
  if (error) throw error;
  return mapOrder(data as Record<string, unknown>);
};

export const getOrderByToken = async (token: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .select("*")
    .eq("public_token", token)
    .maybeSingle();
  if (error) throw error;
  return data ? mapOrder(data as Record<string, unknown>) : null;
};

export const getOrder = async (id: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? mapOrder(data as Record<string, unknown>) : null;
};

export const getOrderByPaypalId = async (paypalOrderId: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .select("*")
    .eq("paypal_order_id", paypalOrderId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapOrder(data as Record<string, unknown>) : null;
};

export const listOrders = async () => {
  const { data, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .select("*")
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) throw error;
  return (data ?? []).map((row) => mapOrder(row as Record<string, unknown>));
};

export const listAwaitingVorkasseOrders = async () => {
  const { data, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .select("*")
    .eq("status", "awaiting_payment")
    .eq("payment_method", "vorkasse");
  if (error) throw error;
  return (data ?? []).map((row) => mapOrder(row as Record<string, unknown>));
};

export type OrderPatch = Partial<{
  status: ShopOrderStatus;
  paypalOrderId: string | null;
  paypalCaptureId: string | null;
  paidAt: string | null;
  campai: ShopOrderCampai;
  lastError: string | null;
}>;

/**
 * Ändert eine Bestellung und hängt optional einen Verlaufseintrag an. Mit
 * `onlyIfStatus` greift die Änderung nur, wenn die Bestellung noch in diesem
 * Status ist — so kann eine Zahlung nicht doppelt verbucht werden, wenn
 * Rückleitung und Webhook gleichzeitig ankommen. Gibt null zurück, wenn
 * nichts geändert wurde.
 */
export const updateOrder = async (
  id: string,
  patch: OrderPatch,
  options: { history?: ShopOrderHistoryEntry; onlyIfStatus?: ShopOrderStatus[] } = {},
) => {
  const supabase = createSupabaseAdminClient();
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.status !== undefined) row.status = patch.status;
  if (patch.paypalOrderId !== undefined) row.paypal_order_id = patch.paypalOrderId;
  if (patch.paypalCaptureId !== undefined) row.paypal_capture_id = patch.paypalCaptureId;
  if (patch.paidAt !== undefined) row.paid_at = patch.paidAt;
  if (patch.campai !== undefined) row.campai = patch.campai;
  if (patch.lastError !== undefined) row.last_error = patch.lastError;

  if (options.history) {
    const current = await getOrder(id);
    if (!current) return null;
    row.history = [...current.history, options.history];
  }

  let query = supabase.from(ORDERS).update(row).eq("id", id);
  if (options.onlyIfStatus) query = query.in("status", options.onlyIfStatus);
  const { data, error } = await query.select("*").maybeSingle();
  if (error) throw error;
  return data ? mapOrder(data as Record<string, unknown>) : null;
};

/**
 * PayPal-Bestellungen, die nie bezahlt wurden, geben ihren Bestand wieder
 * frei. Läuft beim Lesen des Bestands, damit kein Cron nötig ist.
 */
export const expireStalePaypalOrders = async () => {
  const cutoff = new Date(
    Date.now() - PAYPAL_RESERVATION_MINUTES * 60_000,
  ).toISOString();
  const { error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .update({ status: "expired", updated_at: new Date().toISOString() })
    .eq("status", "awaiting_payment")
    .eq("payment_method", "paypal")
    .lt("created_at", cutoff);
  if (error) throw error;
};

/** Menge je Produkt-ID aus Bestellungen, die den Bestand belegen. */
export const loadReservedQuantities = async () => {
  await expireStalePaypalOrders();
  const { data, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .select("items")
    .in("status", ["awaiting_payment", "paid", "ready", "picked_up"]);
  if (error) throw error;
  const reserved = new Map<string, number>();
  for (const row of data ?? []) {
    for (const item of (row.items as ShopOrderItem[] | null) ?? []) {
      reserved.set(item.productId, (reserved.get(item.productId) ?? 0) + item.qty);
    }
  }
  return reserved;
};

// ---------------------------------------------------------------- Warteliste

/** Trägt ein oder ergänzt die Varianten eines bestehenden Eintrags. */
export const upsertWaitlistEntry = async (entry: {
  productId: string;
  productSlug: string;
  productTitle: string;
  variants: string[];
  email: string;
}) => {
  const supabase = createSupabaseAdminClient();
  const email = entry.email.trim().toLowerCase();
  const { data: existing, error: readError } = await supabase
    .from(WAITLIST)
    .select("*")
    .eq("product_id", entry.productId)
    .eq("email", email)
    .maybeSingle();
  if (readError) throw readError;

  if (existing) {
    const variants = Array.from(
      new Set([...((existing.variants as string[] | null) ?? []), ...entry.variants]),
    );
    const { data, error } = await supabase
      .from(WAITLIST)
      .update({
        variants,
        product_slug: entry.productSlug,
        product_title: entry.productTitle,
        // Wer sich nach einer Benachrichtigung erneut einträgt, will wieder
        // Bescheid bekommen.
        notified_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", existing.id)
      .select("*")
      .single();
    if (error) throw error;
    return mapWaitlist(data as Record<string, unknown>);
  }

  const { data, error } = await supabase
    .from(WAITLIST)
    .insert({
      product_id: entry.productId,
      product_slug: entry.productSlug,
      product_title: entry.productTitle,
      variants: entry.variants,
      email,
    })
    .select("*")
    .single();
  if (error) throw error;
  return mapWaitlist(data as Record<string, unknown>);
};

export const listWaitlist = async () => {
  const { data, error } = await createSupabaseAdminClient()
    .from(WAITLIST)
    .select("*")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => mapWaitlist(row as Record<string, unknown>));
};

export const listPendingWaitlistForProduct = async (productId: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from(WAITLIST)
    .select("*")
    .eq("product_id", productId)
    .is("notified_at", null);
  if (error) throw error;
  return (data ?? []).map((row) => mapWaitlist(row as Record<string, unknown>));
};

/** Produkt-IDs, auf die noch jemand wartet. */
export const listPendingWaitlistProductIds = async () => {
  const { data, error } = await createSupabaseAdminClient()
    .from(WAITLIST)
    .select("product_id")
    .is("notified_at", null);
  if (error) throw error;
  return new Set((data ?? []).map((row) => String(row.product_id)));
};

/**
 * Reserviert einen Eintrag vor dem Versand. Nur wer ihn noch offen vorfindet,
 * bekommt den Zeitstempel zurück; sonst null (schon benachrichtigt, gerade in
 * Arbeit oder ausgetragen). So geht auch bei zwei Servern nur eine Mail raus.
 */
export const claimWaitlistEntry = async (id: string) => {
  const claimedAt = new Date().toISOString();
  const { data, error } = await createSupabaseAdminClient()
    .from(WAITLIST)
    .update({ notified_at: claimedAt, updated_at: claimedAt })
    .eq("id", id)
    .is("notified_at", null)
    .select("id")
    .maybeSingle();
  if (error) throw error;
  return data ? claimedAt : null;
};

/** Gibt eine Reservierung nach fehlgeschlagenem Versand wieder frei. */
export const releaseWaitlistEntry = async (id: string, claimedAt: string) => {
  const { error } = await createSupabaseAdminClient()
    .from(WAITLIST)
    .update({ notified_at: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("notified_at", claimedAt);
  if (error) throw error;
};

/** Gibt den gelöschten Eintrag zurück, oder null, wenn es ihn nicht (mehr) gab. */
export const deleteWaitlistByToken = async (token: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from(WAITLIST)
    .delete()
    .eq("unsubscribe_token", token)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data ? mapWaitlist(data as Record<string, unknown>) : null;
};

export const countOpenShopOrders = async () => {
  const { count, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .select("id", { count: "exact", head: true })
    .eq("status", "paid");
  if (error) throw error;
  return count ?? 0;
};
