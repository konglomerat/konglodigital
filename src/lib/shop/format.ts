/** 2500 → „25,00 €“ */
export const formatEuro = (cents: number) =>
  new Intl.NumberFormat("de-DE", {
    style: "currency",
    currency: "EUR",
  }).format(cents / 100);

/** Steuersatz aller Shop-Artikel (Campai-Steuercode für 19 % USt). */
export const SHOP_VAT_RATE = 19;

/**
 * Enthaltene Umsatzsteuer eines Bruttobetrags in Cent — so gerundet wie
 * Campai auf der Rechnung (auf die Summe nach Rabatt, nicht je Position).
 */
export const includedVatCents = (grossCents: number) =>
  Math.round((grossCents * SHOP_VAT_RATE) / (100 + SHOP_VAT_RATE));

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isValidEmail = (value: string) => EMAIL_PATTERN.test(value.trim());

