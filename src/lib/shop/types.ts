// Typen des Shops, für Server und Browser. Produkte kommen aus dem
// Payload-CMS (shop-products), Bestellungen und Warteliste aus Supabase.

import { VORKASSE_DUE_DAYS } from "./config";

export type ShopCategory = "schwibboegen" | "merch";
export type ShopProductStatus = "available" | "soon" | "soldout";

export type ShopImage = {
  url: string;
  alt: string;
  width: number | null;
  height: number | null;
};

export type ShopVariant = {
  label: string;
  image: ShopImage | null;
};

export type ShopProduct = {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  teaser: string;
  category: ShopCategory;
  status: ShopProductStatus;
  /** Brutto in Cent; null = „Preis folgt“. */
  priceCents: number | null;
  /** Gesamtbestand laut CMS; null = unbegrenzt. */
  stock: number | null;
  /** Noch verkäuflich nach Abzug offener und bezahlter Bestellungen. */
  remaining: number | null;
  maxPerOrder: number;
  /** Kostenstelle 2 in Campai (Werkbereich), auf die der Erlös gebucht wird. */
  costCenter2: number;
  images: ShopImage[];
  /**
   * Vorschaubild für geteilte Links (WhatsApp, Signal, Telegram …): der
   * 1200×630-Zuschnitt „og“ des ersten Produktbilds aus dem CMS, sonst das
   * Original. null ohne Bild.
   */
  shareImage: ShopImage | null;
  variants: ShopVariant[];
  description: string[];
  specs: Array<{ label: string; value: string }>;
  faq: Array<{ question: string; answer: string }>;
  buildIntro: string;
  buildSteps: Array<{ title: string; text: string; image: ShopImage | null }>;
  buildPdfUrl: string | null;
  safetyNote: string;
};

/** Kann man das Produkt gerade in den Warenkorb legen? */
export const isPurchasable = (product: ShopProduct) =>
  product.status === "available" &&
  product.priceCents !== null &&
  product.priceCents > 0 &&
  (product.remaining === null || product.remaining > 0);

/** So liegt der Warenkorb im localStorage — ohne Preise. */
export type CartLine = {
  productId: string;
  /** Leer bei Produkten ohne Varianten. */
  variant: string;
  qty: number;
};

export type ShopOrderStatus =
  | "awaiting_payment"
  | "paid"
  | "ready"
  | "picked_up"
  | "cancelled"
  | "expired";

export type ShopPaymentMethod = "paypal" | "vorkasse";

/** Privat oder Firma — bestimmt, wer auf der Rechnung steht. */
export type ShopCustomerType = "private" | "company";

export type ShopOrderItem = {
  productId: string;
  slug: string;
  title: string;
  variant: string;
  unitCents: number;
  qty: number;
  /** Kostenstelle 2 zum Bestellzeitpunkt (fehlt bei sehr alten Bestellungen). */
  costCenter2?: number;
};

/** Ohne eigene Kostenstelle im CMS: Schwibbögen → Laser (59), Merch → Basis (50). */
export const DEFAULT_COST_CENTER2: Record<ShopCategory, number> = {
  schwibboegen: 59,
  merch: 50,
};

export type ShopOrderCampai = {
  debtorAccount?: number;
  invoiceId?: string;
  invoiceNumber?: string;
  /**
   * Verwendungszweck, den Campai bei Vorkasse auf die Rechnung druckt
   * (sepaCreditTransfer.referenceId). Nur damit ordnet Campai die
   * Überweisung automatisch zu.
   */
  paymentReference?: string;
  paymentId?: string;
  /** Wann die Rechnung als PDF an die Kundschaft ging. */
  invoiceMailedAt?: string;
};

export type ShopOrderHistoryEntry = {
  at: string;
  /** E-Mail der handelnden Person aus der Verwaltung, sonst „system“. */
  by: string;
  action: string;
};

export type ShopOrder = {
  id: string;
  number: string;
  publicToken: string;
  status: ShopOrderStatus;
  paymentMethod: ShopPaymentMethod;
  customerType: ShopCustomerType;
  /** Nur bei Firma; steht dann als Rechnungsempfänger auf der Rechnung. */
  companyName: string | null;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  addressLine: string;
  zip: string;
  city: string;
  items: ShopOrderItem[];
  /** Eingelöster Gutscheincode, null ohne Gutschein. */
  couponCode: string | null;
  /** Rabatt in Cent (brutto); 0 ohne Gutschein. */
  discountCents: number;
  /** Zu zahlender Betrag nach Rabatt. */
  totalCents: number;
  paypalOrderId: string | null;
  paypalCaptureId: string | null;
  paidAt: string | null;
  /** Vorkasse: wann die Zahlungserinnerung verschickt wurde. */
  paymentRemindedAt: string | null;
  campai: ShopOrderCampai;
  history: ShopOrderHistoryEntry[];
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ShopCouponKind = "percent" | "amount";

export type ShopCoupon = {
  id: string;
  code: string;
  kind: ShopCouponKind;
  /** percent: 1–99, amount: Cent. */
  value: number;
  active: boolean;
  validFrom: string | null;
  validUntil: string | null;
  maxRedemptions: number | null;
  minOrderCents: number | null;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
  /** Bestellungen, die den Code belegen (offen oder bezahlt). */
  redemptions: number;
};

export type ShopWaitlistEntry = {
  id: string;
  productId: string;
  productSlug: string;
  productTitle: string;
  variants: string[];
  email: string;
  unsubscribeToken: string;
  notifiedAt: string | null;
  createdAt: string;
};

export const ORDER_STATUS_LABEL: Record<ShopOrderStatus, string> = {
  awaiting_payment: "Zahlung offen",
  paid: "Bezahlt",
  ready: "Abholbereit",
  picked_up: "Abgeholt",
  cancelled: "Storniert",
  expired: "Abgebrochen",
};

export const PAYMENT_METHOD_LABEL: Record<ShopPaymentMethod, string> = {
  paypal: "PayPal",
  vorkasse: "Vorkasse",
};

/** Vorkasse über dem Zahlungsziel und noch offen. Für die Verwaltung. */
export const isVorkasseOverdue = (order: ShopOrder, now = Date.now()) =>
  order.paymentMethod === "vorkasse" &&
  order.status === "awaiting_payment" &&
  now - new Date(order.createdAt).getTime() > VORKASSE_DUE_DAYS * 24 * 60 * 60 * 1000;
