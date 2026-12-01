import { getVolkshausInvoiceDetails } from "./volkshaus-admin-edit";
import "server-only";

import {
  CampaiSalesConfigurationError,
  createSalesDebtor,
  findDebtorByEmailAndName,
  resolveTaxCode19 as resolveSharedTaxCode19,
} from "@/lib/campai-sales";
import { mergeCampaiTags } from "@/lib/campai-booking-tags";
import {
  loadCampaiConfig,
  loadInvoiceAccount,
} from "@/lib/campai-receipts/config";
import {
  getEffectiveVolkshausPrice,
  type VolkshausBooking,
} from "@/lib/volkshaus-booking";

type InvoiceResult = {
  invoiceId: string;
  debtorAccount: number;
  status: "draft_created" | "created";
};

export class VolkshausCampaiConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VolkshausCampaiConfigurationError";
  }
}

const parsePositiveInteger = (value: string | undefined) => {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const assertCampaiConfig = () => {
  const config = loadCampaiConfig();
  const costCenter1 = parsePositiveInteger(process.env.CAMPAI_COST_CENTER1);
  const costCenter2 = parsePositiveInteger(
    process.env.CAMPAI_VOLKSHAUS_COST_CENTER2,
  );

  if (!costCenter1) {
    throw new VolkshausCampaiConfigurationError(
      "CAMPAI_COST_CENTER1 fehlt oder ist ungültig.",
    );
  }
  if (!costCenter2) {
    throw new VolkshausCampaiConfigurationError(
      "CAMPAI_VOLKSHAUS_COST_CENTER2 fehlt. Die Buchung ist bestätigt; die Rechnung kann nach Konfiguration erneut angelegt werden.",
    );
  }

  return {
    config,
    costCenter1,
    costCenter2,
    positionAccount: loadInvoiceAccount(),
  };
};

const getExactDebtorByEmail = ({
  booking,
  apiKey,
  baseUrl,
}: {
  booking: VolkshausBooking;
  apiKey: string;
  baseUrl: string;
}) =>
  findDebtorByEmailAndName({
    apiKey,
    baseUrl,
    email: booking.email,
    name: booking.organization || booking.customerName,
  });

const createDebtor = ({
  booking,
  apiKey,
  baseUrl,
}: {
  booking: VolkshausBooking;
  apiKey: string;
  baseUrl: string;
}) =>
  createSalesDebtor({
    apiKey,
    baseUrl,
    debtor: {
      name: booking.organization || booking.customerName,
      type: booking.organization ? "business" : "person",
      email: booking.email,
      address: {
        zip: booking.billingZip,
        city: booking.billingCity,
        addressLine: booking.billingAddressLine,
        details1: booking.organization ? booking.customerName : undefined,
      },
    },
  });

const resolveTaxCode19 = async (params: {
  apiKey: string;
  organizationId: string;
}) => {
  try {
    return await resolveSharedTaxCode19(params);
  } catch (error) {
    if (error instanceof CampaiSalesConfigurationError) {
      throw new VolkshausCampaiConfigurationError(error.message);
    }
    throw error;
  }
};

const dateAfterDays = (days: number) => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

export const createCampaiInvoiceForVolkshausBooking = async (
  booking: VolkshausBooking,
): Promise<InvoiceResult> => {
  if (booking.campaiInvoiceId && booking.campaiDebtorAccount) {
    return {
      invoiceId: booking.campaiInvoiceId,
      debtorAccount: booking.campaiDebtorAccount,
      status: booking.invoiceStatus === "created" ? "created" : "draft_created",
    };
  }

  const invoiceDetails = getVolkshausInvoiceDetails(booking);
  booking = {
    ...booking,
    organization:
      invoiceDetails.recipient === booking.customerName
        ? null
        : invoiceDetails.recipient,
  };
  const { config, costCenter1, costCenter2, positionAccount } =
    assertCampaiConfig();
  const taxCode = await resolveTaxCode19({
    apiKey: config.apiKey,
    organizationId: config.organizationId,
  });

  const debtorAccount =
    booking.campaiDebtorAccount ??
    (await getExactDebtorByEmail({
      booking,
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
    })) ??
    (await createDebtor({
      booking,
      apiKey: config.apiKey,
      baseUrl: config.baseUrl,
    }));

  const price = getEffectiveVolkshausPrice(booking);
  if (price.netCents <= 0) {
    throw new Error("Der Rechnungsbetrag muss größer als 0 Euro sein.");
  }

  const finalize =
    process.env.VOLKSHAUS_CAMPAI_FINALIZE_INVOICE?.trim().toLowerCase() ===
    "true";
  const receiptDate = new Date().toISOString().slice(0, 10);
  const payload = {
    draft: !finalize,
    address: {
      country: "DE",
      zip: booking.billingZip,
      city: booking.billingCity,
      addressLine: booking.billingAddressLine,
      details1: booking.organization ? booking.customerName : "",
      details2: "",
    },
    title: booking.referenceCode.slice(0, 30),
    intro: invoiceDetails.intro,
    account: debtorAccount,
    isNet: true,
    deliveryDateType: "service",
    receiptDate,
    dueDate: dateAfterDays(
      Math.max(1, Number.parseInt(process.env.CAMPAI_DUE_DAYS ?? "14", 10)),
    ),
    deliveryDate: invoiceDetails.serviceDate,
    email: booking.email,
    sendMethod: "none",
    accountName: booking.organization || booking.customerName,
    receiptNumber: null,
    customerType: "debtor",
    customerNumber: [String(debtorAccount)],
    description: `Buchungsreferenz ${booking.referenceCode}`,
    paid: false,
    note: `Automatisch aus KongloDigital erstellt. Vertrag ${booking.contractHash ?? "ohne Hash"}.`,
    discount: 0,
    discountType: "%",
    // Keep a single taxable total so Campai and the contract share exactly the
    // same cent rounding. Editable positions (including discounts) are itemized
    // in the printed details instead of sending negative invoice unit amounts.
    positions: [
      {
        unitAmount: price.netCents,
        discount: 0,
        description: invoiceDetails.title,
        account: positionAccount,
        details: price.lines
          .map(
            (line) =>
              `${line.quantity} × ${line.description}: ${(line.totalNetCents / 100).toFixed(2)} EUR netto`,
          )
          .join("\n"),
        quantity: 1,
        unit: "",
        costCenter1,
        costCenter2,
        dimensions: [],
        taxCode,
      },
    ],
    doNotSendReceipt: true,
    queueReceiptDocument: false,
    tags: mergeCampaiTags(["API", "VHC", "Raumbuchung"]),
  };

  const response = await fetch(`${config.baseUrl}/receipts/invoice`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": config.apiKey,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      body ||
        `Campai-Rechnung konnte nicht angelegt werden (HTTP ${response.status}).`,
    );
  }

  const result = (await response.json().catch(() => null)) as {
    _id?: string;
    id?: string;
  } | null;
  const invoiceId = result?._id ?? result?.id ?? null;
  if (!invoiceId) {
    throw new Error("Campai hat keine Rechnungs-ID zurückgegeben.");
  }

  return {
    invoiceId,
    debtorAccount,
    status: finalize ? "created" : "draft_created",
  };
};
