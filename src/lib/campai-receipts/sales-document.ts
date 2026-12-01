// Gemeinsamer Teil von Rechnung und Angebot: prüft die Eingaben und baut die
// Felder, die Campai bei receipts/invoice und receipts/offer gleich erwartet.
import { NextResponse } from "next/server";

import { costCenterForbiddenResponse } from "@/lib/access/server";
import {
  type AllowedCostCenters,
  canEditReceiptCostCenters,
} from "@/lib/buchhaltung-werkbereiche";
import { mergeCampaiTags } from "@/lib/campai-booking-tags";
import { validateDebtorAddressForAmount } from "@/lib/campai-debtors";
import {
  loadInvoiceAccount,
  type CampaiConfig,
} from "@/lib/campai-receipts/config";
import { parsePositiveInt } from "@/lib/campai-receipts/parsers";
import {
  MAX_RECEIPT_TAGS,
  parseReceiptTags,
} from "@/lib/campai-receipts/tags";
import { fetchCampaiTaxes } from "@/lib/campai-taxes";
import { isValidCampaiCostCenter1 } from "@/lib/receipt-edit";

type AddressPayload = {
  country: string;
  state?: string;
  zip: string;
  city: string;
  addressLine: string;
  details1?: string;
  details2?: string;
};

type PositionPayload = {
  description: string;
  unit?: string;
  quantity: number;
  unitAmount: number;
  details?: string;
  taxCode?: string | null;
  costCenter2?: string | null;
  discount?: number;
};

export type SalesDocumentBody = {
  address?: AddressPayload;
  email?: string;
  recipientEmail?: string;
  debtorName?: string;
  doNotSendReceipt?: boolean;
  sendByMail?: boolean;
  title?: string;
  intro?: string;
  note?: string;
  internalNote?: string;
  tags?: unknown;
  description?: string;
  positions?: PositionPayload[];
  isNet?: boolean;
  costCenter1?: string | number;
  positionAccount?: string | number;
  customerNumber?: string | number | Array<string | number>;
  invoiceDate?: string;
  dueDate?: string;
};

type TaxRateChoice = "0" | "7" | "19";

const formatDate = (date: Date) => date.toISOString().slice(0, 10);

export const normalizeObjectId = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const normalizeCustomerNumber = (value: unknown): string | null => {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return String(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return value.trim();
  }
  return null;
};

const getValidDefaultCostCenter = (): number | null => {
  const parsed = parsePositiveInt(process.env.CAMPAI_COST_CENTER1);
  if (!parsed) return null;
  return isValidCampaiCostCenter1(parsed) ? parsed : null;
};

export const normalizeDate = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();

  const isoDateMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoDateMatch) {
    const normalized = `${isoDateMatch[1]}-${isoDateMatch[2]}-${isoDateMatch[3]}`;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : normalized;
  }

  const germanDateMatch = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (germanDateMatch) {
    const normalized = `${germanDateMatch[3]}-${germanDateMatch[2].padStart(2, "0")}-${germanDateMatch[1].padStart(2, "0")}`;
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? null : normalized;
  }

  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
};

const normalizeDiscount = (value: unknown) => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.min(100, value));
  }
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value.replace(",", "."));
    if (Number.isFinite(parsed)) return Math.max(0, Math.min(100, parsed));
  }
  return 0;
};

const calculateGrossAmountCents = (positions: PositionPayload[]): number =>
  positions.reduce((sum, position) => {
    if (!Number.isFinite(position.unitAmount) || position.unitAmount <= 0) {
      return sum;
    }
    const quantity =
      typeof position.quantity === "number" && Number.isFinite(position.quantity)
        ? position.quantity
        : 0;
    const lineTotal = Math.round(position.unitAmount * Math.max(0, quantity));
    const discount = normalizeDiscount(position.discount);
    const discountedLineTotal = Math.round(lineTotal * (1 - discount / 100));
    return sum + Math.max(0, discountedLineTotal);
  }, 0);

const parseTaxRateChoice = (value: unknown): TaxRateChoice | null => {
  if (value === 0 || value === 7 || value === 19) {
    return String(value) as TaxRateChoice;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "0" || trimmed === "7" || trimmed === "19"
    ? trimmed
    : null;
};

const resolveTaxCodeOverrides = (): Map<TaxRateChoice, string> => {
  const map = new Map<TaxRateChoice, string>();
  const overrides: Array<[TaxRateChoice, string | undefined]> = [
    ["0", process.env.CAMPAI_TAX_CODE_0?.trim()],
    ["7", process.env.CAMPAI_TAX_CODE_7?.trim()],
    ["19", process.env.CAMPAI_TAX_CODE_19?.trim()],
  ];
  for (const [rate, code] of overrides) {
    if (code) map.set(rate, code);
  }
  return map;
};

const resolveCampaiTaxCodesByRate = async (
  config: CampaiConfig,
): Promise<Map<TaxRateChoice, string>> => {
  const taxes = await fetchCampaiTaxes({
    apiKey: config.apiKey,
    organizationId: config.organizationId,
  }).catch(() => []);
  const result = new Map<TaxRateChoice, string>();

  for (const rate of [0, 7, 19] as const) {
    const matching = taxes.filter(
      (tax) => tax.type === "vat" && tax.rate === rate,
    );
    const preferred =
      matching.find((tax) => tax.builtIn) ?? matching[0] ?? null;
    if (preferred) {
      result.set(String(rate) as TaxRateChoice, preferred.code);
    }
  }

  return result;
};

const normalizeTaxCode = (
  value: unknown,
  taxCodeByRate: Map<TaxRateChoice, string>,
): string | null => {
  const selectedRate = parseTaxRateChoice(value);
  if (selectedRate) {
    if (selectedRate === "0") return null;
    return taxCodeByRate.get(selectedRate) ?? null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed || null;
  }
  return null;
};

const resolvePositionAccount = (body: SalesDocumentBody): number => {
  const requested = parsePositiveInt(body.positionAccount);
  return requested ?? loadInvoiceAccount();
};

const fail = (error: string, status = 400) => ({
  ok: false as const,
  response: NextResponse.json({ error }, { status }),
});

export const prepareSalesDocument = async ({
  body,
  config,
  allowedCostCenters,
  defaultTitle,
}: {
  body: SalesDocumentBody;
  config: CampaiConfig;
  allowedCostCenters: AllowedCostCenters;
  defaultTitle: string;
}) => {
  const tags = mergeCampaiTags(["API"], parseReceiptTags(body.tags)).slice(
    0,
    MAX_RECEIPT_TAGS,
  );

  if (!body.address || !body.positions || body.positions.length === 0) {
    return fail("Missing address or positions.");
  }

  const rawPositions = body.positions.filter(
    (position) => position.unitAmount > 0,
  );
  if (rawPositions.length === 0) {
    return fail("All positions have zero amount.");
  }
  if (
    !canEditReceiptCostCenters(
      rawPositions.map((position) => parsePositiveInt(position.costCenter2)),
      allowedCostCenters,
    )
  ) {
    return { ok: false as const, response: costCenterForbiddenResponse() };
  }

  let defaultPositionAccount: number;
  try {
    defaultPositionAccount = resolvePositionAccount(body);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return fail(message, 500);
  }

  const requestedCostCenter1 = parsePositiveInt(body.costCenter1);
  const defaultCostCenter1 =
    requestedCostCenter1 && isValidCampaiCostCenter1(requestedCostCenter1)
      ? requestedCostCenter1
      : getValidDefaultCostCenter();

  if (body.costCenter1 !== undefined && !requestedCostCenter1) {
    return fail("Missing or invalid numeric costCenter1.");
  }

  if (requestedCostCenter1 && !isValidCampaiCostCenter1(requestedCostCenter1)) {
    return fail(
      "Ungültige Standard-Sphäre. costCenter1 muss mit 1, 2, 3, 4 oder 9 beginnen.",
    );
  }

  const dueDays = Number.parseInt(process.env.CAMPAI_DUE_DAYS ?? "14", 10);
  const fallbackDueDate = formatDate(
    new Date(Date.now() + Math.max(1, dueDays) * 86400000),
  );
  const doNotSendReceipt = body.doNotSendReceipt === true;
  const sendByMail = doNotSendReceipt ? false : body.sendByMail === true;
  const recipientEmail =
    typeof body.recipientEmail === "string"
      ? body.recipientEmail.trim()
      : typeof body.email === "string"
        ? body.email.trim()
        : "";

  if (sendByMail && !recipientEmail) {
    return fail("Missing recipient email for automatic sending.");
  }

  const payloadReceiptDate = normalizeDate(body.invoiceDate);
  const payloadDueDate = normalizeDate(body.dueDate) ?? fallbackDueDate;

  if (!payloadReceiptDate) {
    return fail("Missing or invalid invoice date.");
  }

  const selectedCustomerNumber = Array.isArray(body.customerNumber)
    ? normalizeCustomerNumber(body.customerNumber[0])
    : normalizeCustomerNumber(body.customerNumber);
  const debtorAccount = parsePositiveInt(selectedCustomerNumber);
  const debtorName =
    typeof body.debtorName === "string" ? body.debtorName.trim() : "";
  const internalNote =
    typeof body.internalNote === "string" ? body.internalNote.trim() : "";

  if (!debtorAccount) {
    return fail("Missing or invalid debtor account.");
  }

  if (!debtorName) {
    return fail("Missing debtor name.");
  }

  const debtorAddressValidation = await validateDebtorAddressForAmount({
    config,
    debtorAccount,
    grossAmountCents: calculateGrossAmountCents(rawPositions),
  });

  if (!debtorAddressValidation.ok) {
    return fail(debtorAddressValidation.error, debtorAddressValidation.status);
  }

  const selectedTaxRates = Array.from(
    new Set(
      rawPositions
        .map((position) => parseTaxRateChoice(position.taxCode))
        .filter(
          (value): value is TaxRateChoice => Boolean(value) && value !== "0",
        ),
    ),
  );

  const taxCodeByRate = resolveTaxCodeOverrides();
  if (selectedTaxRates.length > 0) {
    const resolvedFromCampai = await resolveCampaiTaxCodesByRate(config);
    for (const [rate, code] of resolvedFromCampai) {
      if (!taxCodeByRate.has(rate)) taxCodeByRate.set(rate, code);
    }
    const unresolved = selectedTaxRates.filter(
      (rate) => !taxCodeByRate.has(rate),
    );
    if (unresolved.length > 0) {
      return fail(
      `Steuercode-Zuordnung fehlt für ${unresolved.join(", ")}%. Bitte CAMPAI_TAX_CODE_0 / CAMPAI_TAX_CODE_7 / CAMPAI_TAX_CODE_19 setzen oder die Steuercodes in Campai (Accounting Plan) prüfen.`,
    );
    }
  }

  const positions = rawPositions
    .map((position) => {
      const positionCostCenter2 = parsePositiveInt(position.costCenter2);
      if (!defaultCostCenter1 || !positionCostCenter2) return null;

      return {
        unitAmount: position.unitAmount,
        discount: normalizeDiscount(position.discount),
        description: position.description,
        account: defaultPositionAccount,
        details: position.details ?? "",
        quantity: position.quantity,
        unit:
          typeof position.unit === "string" && position.unit.trim()
            ? position.unit.trim()
            : "",
        costCenter1: defaultCostCenter1,
        costCenter2: positionCostCenter2,
        dimensions: [],
        taxCode: normalizeTaxCode(position.taxCode, taxCodeByRate),
      };
    })
    .filter((position): position is NonNullable<typeof position> =>
      Boolean(position),
    );

  if (positions.length === 0) {
    return fail(
      "Bitte mindestens eine gültige Position mit Beschreibung, Menge, Einzelpreis und gültiger Kostenstelle angeben.",
    );
  }

  const invalidRawCostCenter = rawPositions.find(
    (position) => parsePositiveInt(position.costCenter2) === null,
  );
  const invalidCostCenter = positions.find(
    (position) => !isValidCampaiCostCenter1(position.costCenter1),
  );

  if (invalidCostCenter) {
    return fail(
      invalidRawCostCenter
          ? "Ungültige Kostenstelle. Bitte einen gültigen Werkbereich bzw. ein gültiges Projekt auswählen."
          : "Ungültige Standard-Sphäre. CAMPAI_COST_CENTER1 muss mit 1, 2, 3, 4 oder 9 beginnen.",
    );
  }

  return {
    ok: true as const,
    internalNote,
    payload: {
      draft: false,
      address: {
        ...body.address,
        country: String(body.address.country),
      },
      title: body.title?.trim() || defaultTitle,
      intro: body.intro?.trim() || "",
      account: debtorAccount,
      isNet: body.isNet ?? true,
      receiptDate: payloadReceiptDate,
      dueDate: payloadDueDate,
      email: recipientEmail,
      sendMethod: sendByMail ? "email" : "none",
      accountName: debtorName,
      receiptNumber: null,
      customerType: "debtor",
      customerNumber: selectedCustomerNumber ? [selectedCustomerNumber] : [],
      description: body.description ?? "",
      note: body.note ?? "",
      discount: 0,
      discountType: "%",
      positions,
      doNotSendReceipt,
      queueReceiptDocument: sendByMail,
      tags,
    },
  };
};
