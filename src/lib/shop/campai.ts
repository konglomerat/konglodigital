// Shop-Bestellungen in Campai: Debitor finden oder anlegen, Rechnung mit
// einer Position je Warenkorbzeile, bei PayPal danach die Zahlung auf das
// PayPal-Geldkonto. Vorbild sind die Volkshaus-Rechnungen und der Guide
// „Turn club-shop orders into reviewed invoice drafts“ von Campai: Debitor
// vorab lesen (gesperrt?), Receipt-ID sofort speichern, Ergebnis zurücklesen.
//
// Jeder Schritt landet in order.campai, bevor der nächste beginnt. Bricht
// etwas ab, macht ein erneuter Aufruf dort weiter, statt doppelt anzulegen.
import "server-only";

import { type CampaiBankDetails, readCampaiBankDetails } from "@/lib/campai-bank-details";
import { mergeCampaiTags } from "@/lib/campai-booking-tags";
import { sepaCreditTransferPayment } from "@/lib/campai-sepa";
import {
  loadCampaiConfig,
  loadInvoiceAccount,
  type CampaiConfig,
} from "@/lib/campai-receipts/config";
import {
  createSalesDebtor,
  findDebtorByEmailAndName,
  isDebtorBlocked,
  resolveTaxCode19,
} from "@/lib/campai-sales";

import { VORKASSE_DUE_DAYS } from "./config";
import { formatEuro, includedVatCents, SHOP_VAT_RATE } from "./format";
import { historyEntry, updateOrder } from "./store";
import { DEFAULT_COST_CENTER2, type ShopOrder } from "./types";

const isPaypalOrder = (order: ShopOrder) => order.paymentMethod === "paypal";

const personName = (order: ShopOrder) => `${order.firstName} ${order.lastName}`.trim();

/** Rechnungsempfänger: bei Firma der Firmenname, sonst die Person. */
const billingName = (order: ShopOrder) =>
  order.customerType === "company" && order.companyName?.trim()
    ? order.companyName.trim()
    : personName(order);

/** Bei Firma steht die bestellende Person als „z. Hd.“ in der Anschrift. */
const billingAttention = (order: ShopOrder) =>
  order.customerType === "company" && order.companyName?.trim() ? `z. Hd. ${personName(order)}` : "";

/**
 * Netto, Steuer und Brutto ausdrücklich, weil Campais Bruttovorlage nur
 * „enthält 19 % USt“ druckt. Gerundet wie Campai, damit beides übereinstimmt.
 */
export const vatBreakdownLine = (totalCents: number) => {
  const vat = includedVatCents(totalCents);
  return `Nettobetrag ${formatEuro(totalCents - vat)} · ${SHOP_VAT_RATE} % USt ${formatEuro(vat)} · Gesamtbetrag ${formatEuro(totalCents)}`;
};

export class ShopCampaiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShopCampaiConfigurationError";
  }
}

const parsePositiveInteger = (value: string | undefined) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const loadShopCampaiSettings = () => {
  const config = loadCampaiConfig();
  const costCenter1 = parsePositiveInteger(process.env.CAMPAI_COST_CENTER1);
  if (!costCenter1) {
    throw new ShopCampaiConfigurationError("CAMPAI_COST_CENTER1 fehlt oder ist ungültig.");
  }
  return { config, costCenter1, positionAccount: loadInvoiceAccount() };
};

// ------------------------------------------------------------- Geldkonten
// Bankverbindung für Vorkasse und Gegenkonto für PayPal kommen aus den
// Geldkonten in Campai („0104 Aufbau“ und „PayPal“), nicht aus der Umgebung.
// Wird ein Konto dort umbenannt, scheitert der Shop laut statt still falsch.

type CampaiCashAccount = {
  _id: string;
  name?: string | null;
  account?: number | null;
  bankDetails?: CampaiBankDetails;
  ownerName?: string | null;
  bankName?: string | null;
  archivedAt?: string | null;
};

const VORKASSE_ACCOUNT_PATTERN = /\baufbau\b/i;
const PAYPAL_ACCOUNT_PATTERN = /\bpaypal\b/i;
const CASH_ACCOUNTS_TTL_MS = 10 * 60_000;

let cashAccountsCache: { at: number; accounts: CampaiCashAccount[] } | null = null;

const loadCashAccounts = async (): Promise<CampaiCashAccount[]> => {
  if (cashAccountsCache && Date.now() - cashAccountsCache.at < CASH_ACCOUNTS_TTL_MS) {
    return cashAccountsCache.accounts;
  }
  const config = loadCampaiConfig();
  const response = await fetch(`${config.baseUrl}/finance/cash/accounts/list`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": config.apiKey },
    body: JSON.stringify({ limit: 100, offset: 0 }),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`Campai-Geldkonten nicht lesbar (HTTP ${response.status}).`);
  }
  const payload = (await response.json().catch(() => null)) as {
    cashAccounts?: CampaiCashAccount[];
  } | null;
  const accounts = (payload?.cashAccounts ?? []).filter((account) => !account.archivedAt);
  cashAccountsCache = { at: Date.now(), accounts };
  return accounts;
};

const findCashAccount = async (pattern: RegExp, label: string) => {
  const account = (await loadCashAccounts()).find((entry) => pattern.test(entry.name ?? ""));
  if (!account) {
    throw new ShopCampaiConfigurationError(
      `In Campai gibt es kein Geldkonto „${label}“ (Finanzen → Geldkonten).`,
    );
  }
  return account;
};

export type ShopBankDetails = { holder: string; iban: string; bic: string; bankName: string };

const formatIban = (iban: string) => iban.replace(/\s+/g, "").replace(/(.{4})/g, "$1 ").trim();

/** Bankverbindung für Vorkasse aus dem Campai-Geldkonto „Aufbau“. */
export const loadShopBankDetails = async (): Promise<ShopBankDetails | null> => {
  try {
    const account = await findCashAccount(VORKASSE_ACCOUNT_PATTERN, "Aufbau");
    const { iban, bic } = readCampaiBankDetails(account);
    if (!iban) return null;
    return {
      holder: account.ownerName?.trim() || "Konglomerat e.V.",
      iban: formatIban(iban),
      bic,
      bankName: account.bankName?.trim() ?? "",
    };
  } catch (error) {
    console.error("[shop] Bankverbindung aus Campai nicht ladbar", error);
    return null;
  }
};

const today = () => new Date().toISOString().slice(0, 10);

const dateAfterDays = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

type ReceiptResponse = {
  _id?: string;
  receiptNumber?: string | null;
  draft?: boolean | null;
  completing?: boolean | null;
  totalGrossAmount?: number | null;
  totalAmountLeftToPay?: number | null;
  paymentMethod?: {
    sepaCreditTransfer?: { referenceId?: string | null } | null;
  } | null;
};

const receiptPaymentReference = (receipt: ReceiptResponse | null) =>
  receipt?.paymentMethod?.sepaCreditTransfer?.referenceId?.trim() || undefined;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const readCampaiReceipt = async (
  config: CampaiConfig,
  receiptId: string,
  { waitForCompletion = true } = {},
): Promise<ReceiptResponse | null> => {
  for (let attempt = 0; attempt < (waitForCompletion ? 5 : 1); attempt += 1) {
    if (attempt > 0) await sleep(600);
    const response = await fetch(
      `${config.baseUrl}/finance/receipts/${encodeURIComponent(receiptId)}`,
      { headers: { "X-API-Key": config.apiKey }, cache: "no-store" },
    );
    if (!response.ok) continue;
    const receipt = (await response.json().catch(() => null)) as ReceiptResponse | null;
    if (!receipt) continue;
    if (waitForCompletion && receipt.completing) continue;
    return receipt;
  }
  return null;
};

const ensureDebtor = async (
  order: ShopOrder,
  config: CampaiConfig,
): Promise<number> => {
  if (order.campai.debtorAccount) return order.campai.debtorAccount;
  const name = billingName(order);
  const isCompany = order.customerType === "company";
  const existing = await findDebtorByEmailAndName({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    email: order.email,
    name,
  });
  if (existing) {
    if (await isDebtorBlocked({ apiKey: config.apiKey, baseUrl: config.baseUrl, account: existing })) {
      throw new Error(`Der Campai-Debitor ${existing} ist gesperrt.`);
    }
    return existing;
  }
  return createSalesDebtor({
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    debtor: {
      name,
      type: isCompany ? "business" : "person",
      email: order.email,
      address: {
        zip: order.zip,
        city: order.city,
        addressLine: order.addressLine,
        ...(isCompany ? { details1: billingAttention(order) } : {}),
      },
    },
  });
};

/**
 * Legt (falls noch nicht geschehen) Debitor und Rechnung an und gibt die
 * aktualisierte Bestellung zurück. Wirft bei Fehlern; die Aufrufer schreiben
 * den Fehler nach last_error.
 */
export const ensureShopInvoice = async (order: ShopOrder): Promise<ShopOrder> => {
  if (order.campai.invoiceId) return order;

  const { config, costCenter1, positionAccount } = loadShopCampaiSettings();
  const taxCode = await resolveTaxCode19({
    apiKey: config.apiKey,
    organizationId: config.organizationId,
  });

  const debtorAccount = await ensureDebtor(order, config);
  if (debtorAccount !== order.campai.debtorAccount) {
    order =
      (await updateOrder(order.id, {
        campai: { ...order.campai, debtorAccount },
      })) ?? order;
  }

  const vorkasseAccount = isPaypalOrder(order)
    ? null
    : await findCashAccount(VORKASSE_ACCOUNT_PATTERN, "Aufbau");
  const sepaPayment = vorkasseAccount ? sepaCreditTransferPayment(vorkasseAccount._id) : null;
  const name = billingName(order);
  const isPaypal = isPaypalOrder(order);
  const payload = {
    draft: false,
    address: {
      country: "DE",
      zip: order.zip,
      city: order.city,
      addressLine: order.addressLine,
      details1: billingAttention(order),
      details2: "",
    },
    title: `Shop ${order.number}`.slice(0, 30),
    intro: isPaypal
      ? "Vielen Dank für deine Bestellung im Konglomerat-Shop. Du hast bereits per PayPal bezahlt."
      : "Vielen Dank für deine Bestellung im Konglomerat-Shop. Abholung im Konglomerat, Jagdweg 1–3, Dresden.",
    account: debtorAccount,
    isNet: false,
    deliveryDateType: "delivery",
    receiptDate: today(),
    dueDate: dateAfterDays(isPaypal ? 0 : VORKASSE_DUE_DAYS),
    deliveryDate: today(),
    email: order.email,
    // Die Bestellbestätigung schickt der Shop selbst; Campai verschickt nichts.
    sendMethod: "none",
    doNotSendReceipt: true,
    queueReceiptDocument: false,
    accountName: name,
    receiptNumber: null,
    customerType: "debtor",
    customerNumber: [String(debtorAccount)],
    description: `Shop-Bestellung ${order.number}`,
    paid: false,
    // Erkennungszeichen, falls die Antwort verloren geht und jemand in
    // Campai nach der Bestellung sucht.
    note: [
      vatBreakdownLine(order.totalCents),
      `Shop-Bestellung ${order.number} (${isPaypal ? "PayPal" : "Vorkasse"})${order.couponCode ? `, Gutschein ${order.couponCode}` : ""}. Automatisch aus KongloDigital erstellt.`,
    ].join("\n\n"),
    // Gutschein als Rabatt auf die ganze Rechnung, in Cent brutto — so
    // stimmt die Summe centgenau mit Shop und PayPal überein.
    discount: order.discountCents,
    discountType: order.discountCents > 0 ? "amount" : "%",
    paymentMethod: sepaPayment ? { type: "sepaCreditTransfer", sepaCreditTransfer: sepaPayment } : null,
    positions: order.items.map((item) => ({
      unitAmount: item.unitCents,
      discount: 0,
      description: item.title,
      details: item.variant ? `Variante: ${item.variant}` : "",
      account: positionAccount,
      quantity: item.qty,
      unit: "",
      costCenter1,
      costCenter2: item.costCenter2 ?? DEFAULT_COST_CENTER2.schwibboegen,
      dimensions: [],
      taxCode,
    })),
    tags: mergeCampaiTags(["API", "Shop"]),
  };

  const response = await fetch(`${config.baseUrl}/receipts/invoice`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": config.apiKey },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      body || `Campai-Rechnung konnte nicht angelegt werden (HTTP ${response.status}).`,
    );
  }
  const created = (await response.json().catch(() => null)) as { _id?: string; id?: string } | null;
  const invoiceId = created?._id ?? created?.id ?? null;
  if (!invoiceId) {
    throw new Error("Campai hat keine Rechnungs-ID zurückgegeben.");
  }

  // Erst speichern, dann weiterlesen — sonst entsteht bei einem Abbruch an
  // dieser Stelle beim nächsten Versuch eine zweite Rechnung.
  order =
    (await updateOrder(
      order.id,
      {
        campai: {
          ...order.campai,
          debtorAccount,
          invoiceId,
          ...(sepaPayment ? { paymentReference: sepaPayment.referenceId } : {}),
        },
      },
      { history: historyEntry("Campai-Rechnung angelegt") },
    )) ?? order;

  const receipt = await readCampaiReceipt(config, invoiceId);
  if (receipt?.totalGrossAmount != null && Math.round(receipt.totalGrossAmount) !== order.totalCents) {
    console.warn(
      `[shop] Campai-Summe ${receipt.totalGrossAmount} weicht von Bestellung ${order.number} (${order.totalCents}) ab.`,
    );
  }
  // Was Campai tatsächlich gespeichert hat, zählt — auch beim Verwendungszweck.
  const paymentReference = receiptPaymentReference(receipt) ?? order.campai.paymentReference;
  if (receipt?.receiptNumber || paymentReference !== order.campai.paymentReference) {
    order =
      (await updateOrder(order.id, {
        campai: {
          ...order.campai,
          ...(receipt?.receiptNumber ? { invoiceNumber: receipt.receiptNumber } : {}),
          paymentReference,
        },
      })) ?? order;
  }
  return order;
};

/**
 * Bucht eine PayPal-Zahlung auf die Rechnung (wie „bar bezahlt“, nur mit dem
 * Sachkonto des Campai-Geldkontos „PayPal“).
 */
export const ensureShopPaypalPayment = async (order: ShopOrder): Promise<ShopOrder> => {
  if (order.paymentMethod !== "paypal" || order.campai.paymentId || !order.campai.invoiceId) {
    return order;
  }
  const { config } = loadShopCampaiSettings();
  const paypalCashAccount = await findCashAccount(PAYPAL_ACCOUNT_PATTERN, "PayPal");
  if (!paypalCashAccount.account) {
    throw new ShopCampaiConfigurationError("Das Campai-Geldkonto „PayPal“ hat kein Sachkonto.");
  }
  const account = paypalCashAccount.account;
  const receipt = await readCampaiReceipt(config, order.campai.invoiceId);
  const left = receipt?.totalAmountLeftToPay ?? receipt?.totalGrossAmount ?? order.totalCents;
  if (left <= 0) {
    return (
      (await updateOrder(order.id, { campai: { ...order.campai, paymentId: "bereits-bezahlt" } })) ??
      order
    );
  }

  const response = await fetch(
    `${config.baseUrl}/finance/receipts/${encodeURIComponent(order.campai.invoiceId)}/payments`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": config.apiKey },
      body: JSON.stringify({
        amount: Math.round(left),
        account,
        date: (order.paidAt ?? new Date().toISOString()).slice(0, 10),
        note: `PayPal ${order.paypalCaptureId ?? ""}`.trim(),
      }),
      cache: "no-store",
    },
  );
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(body || `PayPal-Zahlung nicht in Campai gebucht (HTTP ${response.status}).`);
  }
  const result = (await response.json().catch(() => null)) as { paymentId?: string } | null;
  return (
    (await updateOrder(
      order.id,
      { campai: { ...order.campai, paymentId: result?.paymentId ?? "gebucht" } },
      { history: historyEntry("PayPal-Zahlung in Campai gebucht") },
    )) ?? order
  );
};

/** Offener Betrag der Rechnung in Cent, oder null, wenn nicht lesbar. */
export const loadShopInvoiceAmountLeft = async (invoiceId: string) => {
  const config = loadCampaiConfig();
  const receipt = await readCampaiReceipt(config, invoiceId, { waitForCompletion: false });
  if (!receipt || receipt.draft) return null;
  const left = receipt.totalAmountLeftToPay;
  return typeof left === "number" && Number.isFinite(left) ? Math.round(left) : null;
};

/**
 * Rechnungsnummer und Verwendungszweck nachladen, wenn sie beim Anlegen
 * fehlten (oder die Bestellung älter ist als das Feld paymentReference).
 */
export const refreshInvoiceReference = async (order: ShopOrder) => {
  if (!order.campai.invoiceId) return order;
  const needsReference = !isPaypalOrder(order) && !order.campai.paymentReference;
  if (order.campai.invoiceNumber && !needsReference) return order;
  const receipt = await readCampaiReceipt(loadCampaiConfig(), order.campai.invoiceId, {
    waitForCompletion: false,
  });
  const invoiceNumber = receipt?.receiptNumber ?? order.campai.invoiceNumber;
  const paymentReference = receiptPaymentReference(receipt) ?? order.campai.paymentReference;
  if (
    invoiceNumber === order.campai.invoiceNumber &&
    paymentReference === order.campai.paymentReference
  ) {
    return order;
  }
  return (
    (await updateOrder(order.id, {
      campai: { ...order.campai, invoiceNumber, paymentReference },
    })) ?? order
  );
};

/**
 * Die fertige Rechnung als PDF. Campai erzeugt die Datei erst kurz nach dem
 * Anlegen; darum ein paar Versuche, bevor es aufgibt.
 */
export const loadShopInvoicePdf = async (invoiceId: string): Promise<Uint8Array> => {
  const config = loadCampaiConfig();
  let lastProblem = "unbekannt";
  for (let attempt = 0; attempt < 5; attempt += 1) {
    if (attempt > 0) await sleep(1500 * attempt);
    const response = await fetch(
      `${config.baseUrl}/finance/receipts/${encodeURIComponent(invoiceId)}/download`,
      { headers: { "X-API-Key": config.apiKey }, cache: "no-store" },
    );
    if (!response.ok) {
      lastProblem = `HTTP ${response.status}`;
      continue;
    }
    const payload = (await response.json().catch(() => null)) as { url?: string } | null;
    if (!payload?.url) {
      lastProblem = "keine Download-Adresse";
      continue;
    }
    const file = await fetch(payload.url, { cache: "no-store" });
    if (!file.ok) {
      lastProblem = `Datei HTTP ${file.status}`;
      continue;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    // %PDF — sonst hat Campai etwas anderes (z. B. eine Fehlerseite) geliefert.
    if (bytes.length > 4 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
      return bytes;
    }
    lastProblem = "keine PDF-Datei";
  }
  throw new Error(`Rechnungs-PDF aus Campai nicht ladbar (${lastProblem}).`);
};
