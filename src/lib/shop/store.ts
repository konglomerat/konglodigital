// Shop-Bestellungen und Warteliste in Supabase. Nur mit dem Service-Role-
// Client: Kundschaft hat kein Konto, die Verwaltung prüft die App vorher
// (shop.manage).
import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { PAYPAL_RESERVATION_MINUTES } from "./config";
import type {
  ShopCoupon,
  ShopCouponKind,
  ShopOrder,
  ShopCustomerType,
  ShopOrderCampai,
  ShopOrderHistoryEntry,
  ShopOrderItem,
  ShopOrderStatus,
  ShopPaymentMethod,
  ShopWaitlistEntry,
} from "./types";

const ORDERS = "shop_orders";
const WAITLIST = "shop_waitlist";
const COUPONS = "shop_coupons";

/** Bestellungen in diesen Status belegen Gutscheine. */
const ACTIVE_ORDER_STATUSES: ShopOrderStatus[] = [
  "awaiting_payment",
  "paid",
  "ready",
  "picked_up",
];

/**
 * Bestellungen in diesen Status belegen Bestand. Abgeholte Ware ist schon aus
 * dem Lager; der CMS-Bestand ist, was noch im Regal liegt.
 */
const STOCK_ORDER_STATUSES: ShopOrderStatus[] = [
  "awaiting_payment",
  "paid",
  "ready",
];

const mapOrder = (row: Record<string, unknown>): ShopOrder => ({
  id: String(row.id),
  number: String(row.number),
  publicToken: String(row.public_token),
  status: row.status as ShopOrderStatus,
  paymentMethod: row.payment_method as ShopPaymentMethod,
  customerType: row.customer_type === "company" ? "company" : "private",
  companyName: (row.company_name as string | null) ?? null,
  firstName: String(row.first_name),
  lastName: String(row.last_name),
  email: String(row.email),
  phone: (row.phone as string | null) ?? null,
  addressLine: String(row.address_line),
  zip: String(row.zip),
  city: String(row.city),
  items: (row.items as ShopOrderItem[] | null) ?? [],
  couponCode: (row.coupon_code as string | null) ?? null,
  discountCents: Number(row.discount_cents ?? 0),
  totalCents: Number(row.total_cents),
  paypalOrderId: (row.paypal_order_id as string | null) ?? null,
  paypalCaptureId: (row.paypal_capture_id as string | null) ?? null,
  paidAt: (row.paid_at as string | null) ?? null,
  paymentRemindedAt: (row.payment_reminded_at as string | null) ?? null,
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
  customerType: ShopCustomerType;
  companyName: string | null;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  addressLine: string;
  zip: string;
  city: string;
  items: ShopOrderItem[];
  couponCode: string | null;
  discountCents: number;
  totalCents: number;
};

/**
 * Bestand oder Gutschein reichten beim Anlegen nicht mehr: Eine andere
 * Bestellung war schneller. `kind` sagt, welches Feld der Kasse betroffen ist.
 */
export class OrderConflictError extends Error {
  readonly kind: "stock" | "coupon";

  constructor(kind: "stock" | "coupon", message: string) {
    super(message);
    this.name = "OrderConflictError";
    this.kind = kind;
  }
}

/**
 * Legt die Bestellung an. Bestand und Gutscheinlimit prüft die Datenbank
 * dabei selbst unter einer Sperre (shop_place_order), sodass zwei
 * gleichzeitige Bestellungen nicht beide das letzte Stück bekommen.
 * `stock`: Gesamtbestand laut CMS je Produkt-ID, nur begrenzte Produkte.
 */
export const insertOrder = async (order: NewShopOrder, stock: Record<string, number>) => {
  const { data, error } = await createSupabaseAdminClient().rpc("shop_place_order", {
    p_order: {
      payment_method: order.paymentMethod,
      customer_type: order.customerType,
      company_name: order.customerType === "company" ? order.companyName : null,
      first_name: order.firstName,
      last_name: order.lastName,
      email: order.email,
      phone: order.phone,
      address_line: order.addressLine,
      zip: order.zip,
      city: order.city,
      items: order.items,
      coupon_code: order.couponCode,
      discount_cents: order.discountCents,
      total_cents: order.totalCents,
      history: [
        historyEntry("Bestellung eingegangen", order.email),
        ...(order.couponCode
          ? [historyEntry(`Gutschein ${order.couponCode} eingelöst (−${(order.discountCents / 100).toFixed(2)} €)`, order.email)]
          : []),
      ],
    },
    p_stock: stock,
    p_paypal_reservation_minutes: PAYPAL_RESERVATION_MINUTES,
  });
  if (error) {
    if (error.message === "shop_stock") {
      const [productId, left] = String(error.details ?? "").split("|");
      const title = order.items.find((item) => item.productId === productId)?.title ?? "Ein Artikel";
      const remaining = Number(left);
      throw new OrderConflictError(
        "stock",
        remaining > 0
          ? `Von ${title} sind nur noch ${remaining} Stück da.`
          : `${title} ist gerade ausverkauft.`,
      );
    }
    if (error.message === "shop_coupon_exhausted") {
      throw new OrderConflictError("coupon", "Dieser Gutschein ist schon aufgebraucht.");
    }
    if (error.message === "shop_coupon_unknown") {
      throw new OrderConflictError("coupon", "Diesen Gutscheincode kennen wir nicht.");
    }
    throw error;
  }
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

/**
 * Setzt den Erinnerungszeitpunkt nur, wenn noch keiner gesetzt ist. Wer ihn
 * bekommt, verschickt die Mail — so geht auch bei zwei Servern nur eine raus.
 */
export const claimPaymentReminder = async (id: string) => {
  const remindedAt = new Date().toISOString();
  const { data, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .update({ payment_reminded_at: remindedAt, updated_at: remindedAt })
    .eq("id", id)
    .eq("status", "awaiting_payment")
    .is("payment_reminded_at", null)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  return data ? mapOrder(data as Record<string, unknown>) : null;
};

/** Nimmt die Erinnerung zurück, wenn die Mail nicht rausging. */
export const releasePaymentReminder = async (id: string, remindedAt: string) => {
  const { error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .update({ payment_reminded_at: null, updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("payment_reminded_at", remindedAt);
  if (error) throw error;
};

export type OrderPatch = Partial<{
  status: ShopOrderStatus;
  paypalOrderId: string | null;
  paypalCaptureId: string | null;
  paidAt: string | null;
  paymentRemindedAt: string | null;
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
  if (patch.paymentRemindedAt !== undefined) row.payment_reminded_at = patch.paymentRemindedAt;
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
 * frei. Läuft beim Lesen des Bestands, damit kein Cron nötig ist. Prüft
 * PayPal eine Zahlung noch (Capture „pending“, die ID steht schon an der
 * Bestellung), bleibt die Reservierung, bis der Webhook das Ergebnis meldet.
 * shop_place_order in der Datenbank wendet dieselbe Regel an.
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
    .is("paypal_capture_id", null)
    .lt("created_at", cutoff);
  if (error) throw error;
};

/** Menge je Produkt-ID aus Bestellungen, die den Bestand belegen. */
export const loadReservedQuantities = async () => {
  await expireStalePaypalOrders();
  const { data, error } = await createSupabaseAdminClient()
    .from(ORDERS)
    .select("items")
    .in("status", STOCK_ORDER_STATUSES);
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

// ---------------------------------------------------------------- Gutscheine

const mapCoupon = (row: Record<string, unknown>, redemptions = 0): ShopCoupon => ({
  id: String(row.id),
  code: String(row.code),
  kind: row.kind as ShopCouponKind,
  value: Number(row.value),
  active: Boolean(row.active),
  validFrom: (row.valid_from as string | null) ?? null,
  validUntil: (row.valid_until as string | null) ?? null,
  maxRedemptions: row.max_redemptions == null ? null : Number(row.max_redemptions),
  minOrderCents: row.min_order_cents == null ? null : Number(row.min_order_cents),
  note: (row.note as string | null) ?? null,
  createdBy: (row.created_by as string | null) ?? null,
  createdAt: String(row.created_at),
  redemptions,
});

/** Anzahl belegender Bestellungen je Code (offene PayPal-Reste vorher verfallen lassen). */
const loadCouponRedemptions = async (codes?: string[]) => {
  await expireStalePaypalOrders();
  let query = createSupabaseAdminClient()
    .from(ORDERS)
    .select("coupon_code")
    .not("coupon_code", "is", null)
    .in("status", ACTIVE_ORDER_STATUSES);
  if (codes) query = query.in("coupon_code", codes);
  const { data, error } = await query;
  if (error) throw error;
  const counts = new Map<string, number>();
  for (const row of data ?? []) {
    const code = String(row.coupon_code);
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return counts;
};

export const listCoupons = async () => {
  const [{ data, error }, counts] = await Promise.all([
    createSupabaseAdminClient()
      .from(COUPONS)
      .select("*")
      .order("created_at", { ascending: false }),
    loadCouponRedemptions(),
  ]);
  if (error) throw error;
  return (data ?? []).map((row) =>
    mapCoupon(row as Record<string, unknown>, counts.get(String(row.code)) ?? 0),
  );
};

/** Gutschein mit aktueller Einlösezahl, oder null. `code` muss normalisiert sein. */
export const getCouponByCode = async (code: string) => {
  if (!code) return null;
  const { data, error } = await createSupabaseAdminClient()
    .from(COUPONS)
    .select("*")
    .eq("code", code)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const counts = await loadCouponRedemptions([code]);
  return mapCoupon(data as Record<string, unknown>, counts.get(code) ?? 0);
};

export type NewShopCoupon = {
  code: string;
  kind: ShopCouponKind;
  value: number;
  validFrom: string | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  minOrderCents: number | null;
  note: string | null;
  createdBy: string;
};

export class DuplicateCouponError extends Error {}

export const insertCoupon = async (coupon: NewShopCoupon) => {
  const { data, error } = await createSupabaseAdminClient()
    .from(COUPONS)
    .insert({
      code: coupon.code,
      kind: coupon.kind,
      value: coupon.value,
      valid_from: coupon.validFrom,
      valid_until: coupon.validUntil,
      max_redemptions: coupon.maxRedemptions,
      min_order_cents: coupon.minOrderCents,
      note: coupon.note,
      created_by: coupon.createdBy,
    })
    .select("*")
    .single();
  if (error) {
    if (error.code === "23505") throw new DuplicateCouponError(coupon.code);
    throw error;
  }
  return mapCoupon(data as Record<string, unknown>);
};

export const setCouponActive = async (id: string, active: boolean) => {
  const { data, error } = await createSupabaseAdminClient()
    .from(COUPONS)
    .update({ active, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("*")
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const code = String(data.code);
  const counts = await loadCouponRedemptions([code]);
  return mapCoupon(data as Record<string, unknown>, counts.get(code) ?? 0);
};

/**
 * Löscht einen Gutschein, solange keine Bestellung (egal in welchem Status)
 * ihn trägt. Sonst bleibt er zur Nachvollziehbarkeit und wird nur
 * deaktiviert. Gibt „deleted“, „used“ oder „missing“ zurück.
 */
export const deleteCoupon = async (id: string) => {
  const supabase = createSupabaseAdminClient();
  const { data: coupon, error: readError } = await supabase
    .from(COUPONS)
    .select("code")
    .eq("id", id)
    .maybeSingle();
  if (readError) throw readError;
  if (!coupon) return "missing" as const;
  const { count, error: countError } = await supabase
    .from(ORDERS)
    .select("id", { count: "exact", head: true })
    .eq("coupon_code", String(coupon.code));
  if (countError) throw countError;
  if ((count ?? 0) > 0) return "used" as const;
  const { error } = await supabase.from(COUPONS).delete().eq("id", id);
  if (error) throw error;
  return "deleted" as const;
};
