import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { logResult } from "@/lib/activity-log";
import {
  type CampaiPaymentMethodType,
  isCampaiPaymentMethodType,
} from "@/lib/campai-payment-methods";
import {
  loadCampaiConfig,
  type CampaiConfig,
} from "@/lib/campai-receipts/config";
import { parsePositiveInt } from "@/lib/campai-receipts/parsers";
import {
  normalizeDate,
  normalizeObjectId,
  prepareSalesDocument,
  type SalesDocumentBody,
} from "@/lib/campai-receipts/sales-document";
import {
  costCenterForbiddenResponse,
  getBuchhaltungRouteAccess,
} from "@/lib/access/server";
import { isCostCenterAllowed } from "@/lib/buchhaltung-werkbereiche";
import {
  costCenter2ForCashRegisterAccount,
  isCashRegisterAccount,
} from "@/lib/campai-cash-register-balances";
import {
  addCampaiReceiptNotes,
  buildCampaiReceiptCreatorNote,
} from "@/lib/campai-receipt-notes";
import { getMemberProfileByUserId } from "@/lib/member-profiles";

type InvoiceBody = SalesDocumentBody & {
  invoiceId?: string;
  paid?: boolean;
  /** Sachkonto der Barkasse (16000–16999): Rechnung wurde bar bezahlt, die
   *  Zahlung wird nach dem Anlegen mit dieser Kasse verbucht. */
  paidCashRegisterAccount?: string | number;
  paymentMethod?: string;
  paymentCashAccountId?: string;
  deliveryDate?: string;
};

type CashAccountListResponse = {
  cashAccounts?: Array<{
    _id?: string;
    archivedAt?: string | null;
    source?: string;
    finApiConnection?: {
      connectionId?: number;
      hasSepaCreditTransfer?: boolean;
    } | null;
  }>;
};

const normalizePaymentMethodType = (
  value: unknown,
): CampaiPaymentMethodType | null =>
  isCampaiPaymentMethodType(value) ? value : null;

const createSepaReferenceId = () =>
  String(Date.now() % 10_000_000).padStart(7, "0");

const isAvailableCashAccount = async (
  config: CampaiConfig,
  cashAccountId: string,
): Promise<boolean> => {
  const response = await fetch(
    `${config.baseUrl}/finance/cash/accounts/list`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": config.apiKey,
      },
      body: JSON.stringify({ limit: 100, offset: 0, returnCount: false }),
      cache: "no-store",
    },
  );

  if (!response.ok) {
    throw new Error("Campai-Konten konnten nicht geladen werden.");
  }

  const payload = (await response.json().catch(() => null)) as
    | CashAccountListResponse
    | null;
  const accounts = Array.isArray(payload?.cashAccounts)
    ? payload.cashAccounts
    : [];

  return accounts.some(
    (account) =>
      typeof account._id === "string" &&
      account._id.trim() === cashAccountId &&
      !account.archivedAt &&
      (account.finApiConnection?.hasSepaCreditTransfer === true ||
        account.source === "bank"),
  );
};

type ReceiptAmountResponse = {
  completing?: boolean | null;
  totalGrossAmount?: number | null;
  totalAmountLeftToPay?: number | null;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Offener Betrag der frisch angelegten Rechnung. Campai rechnet die Summen
// selbst (Netto/Brutto, Rabatt, Steuer) — deshalb von dort lesen statt
// nachrechnen, und kurz warten, solange der Beleg noch `completing` ist.
const loadAmountLeftToPay = async (
  config: CampaiConfig,
  receiptId: string,
): Promise<number | null> => {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (attempt > 0) await sleep(500);
    const response = await fetch(
      `${config.baseUrl}/finance/receipts/${encodeURIComponent(receiptId)}`,
      {
        headers: { "X-API-Key": config.apiKey },
        cache: "no-store",
      },
    );
    if (!response.ok) continue;
    const receipt = (await response.json().catch(() => null)) as
      | ReceiptAmountResponse
      | null;
    if (!receipt || receipt.completing) continue;
    const amount = receipt.totalAmountLeftToPay ?? receipt.totalGrossAmount;
    if (typeof amount === "number" && Number.isFinite(amount)) {
      return Math.round(amount);
    }
  }
  return null;
};

// „Bar bezahlt“: Zahlung mit der Barkasse auf die Rechnung buchen — wie
// „Zahlung erfassen → Kasse“ in Campai. Danach steht die Rechnung auf bezahlt
// und der Betrag im Kassenbuch der Kasse.
const addCashRegisterPayment = async ({
  config,
  receiptId,
  cashRegisterAccount,
  date,
}: {
  config: CampaiConfig;
  receiptId: string;
  cashRegisterAccount: number;
  date: string;
}): Promise<{ ok: true } | { ok: false; error: string }> => {
  const amount = await loadAmountLeftToPay(config, receiptId);
  if (amount === null) {
    return {
      ok: false,
      error: "Der offene Betrag der Rechnung konnte nicht gelesen werden.",
    };
  }
  if (amount <= 0) {
    return { ok: true };
  }

  const response = await fetch(
    `${config.baseUrl}/finance/receipts/${encodeURIComponent(receiptId)}/payments`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": config.apiKey,
      },
      body: JSON.stringify({
        amount,
        account: cashRegisterAccount,
        date,
        note: "Bar bezahlt",
      }),
      cache: "no-store",
    },
  );

  if (!response.ok) {
    const errorBody = await response.text().catch(() => "");
    return {
      ok: false,
      error: errorBody || `Campai-Fehler ${response.status}`,
    };
  }

  return { ok: true };
};

export const POST = async (request: NextRequest) => {
  const routeAccess = await getBuchhaltungRouteAccess(request, "receipts.edit");
  if (!routeAccess.ok) {
    return routeAccess.response;
  }
  const { supabase, user } = routeAccess;

  let config: CampaiConfig;
  try {
    config = loadCampaiConfig();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }

  const memberProfile = await getMemberProfileByUserId(supabase, user.id);
  const creatorNote = buildCampaiReceiptCreatorNote({
    user,
    memberProfile,
  });

  const body = (await request.json()) as InvoiceBody;

  // Barkasse frei wählbar, weil Positionen verschiedene Kostenstellen haben
  // können — aber nur eine, auf die der Bereich auch buchen darf.
  const paidInCash =
    body.paidCashRegisterAccount !== undefined &&
    body.paidCashRegisterAccount !== "";
  const paidCashRegisterAccount = paidInCash
    ? parsePositiveInt(body.paidCashRegisterAccount)
    : null;
  if (paidInCash) {
    if (
      !paidCashRegisterAccount ||
      !isCashRegisterAccount(paidCashRegisterAccount)
    ) {
      return NextResponse.json(
        { error: "Bitte eine gültige Barkasse auswählen." },
        { status: 400 },
      );
    }
    if (
      !isCostCenterAllowed(
        costCenter2ForCashRegisterAccount(paidCashRegisterAccount),
        routeAccess.allowedCostCenters,
      )
    ) {
      return costCenterForbiddenResponse();
    }
  }

  const payloadDeliveryDate = normalizeDate(body.deliveryDate);
  const existingInvoiceId = normalizeObjectId(body.invoiceId);

  if (body.invoiceId !== undefined && !existingInvoiceId) {
    return NextResponse.json(
      { error: "Ungueltige bestehende Campai-Rechnungs-ID." },
      { status: 400 },
    );
  }

  const paymentMethodType = normalizePaymentMethodType(body.paymentMethod);
  const paymentCashAccountId = normalizeObjectId(body.paymentCashAccountId);
  const prepared = await prepareSalesDocument({
    body,
    config,
    allowedCostCenters: routeAccess.allowedCostCenters,
    defaultTitle: "Rechnung",
  });
  if (!prepared.ok) {
    return prepared.response;
  }
  const { internalNote } = prepared;
  const payloadReceiptDate = prepared.payload.receiptDate;

  let paymentMethodPayload:
    | {
        type: CampaiPaymentMethodType;
        sepaCreditTransfer?: {
          cashAccount: string;
          referenceId: string;
          epcQRData: string;
          sepaMsgId: null;
        };
      }
    | undefined;

  if (paymentMethodType === "sepaCreditTransfer") {
    if (!paymentCashAccountId) {
      return NextResponse.json(
        { error: "Bitte ein Konto für Überweisung auswählen." },
        { status: 400 },
      );
    }

    const hasCashAccount = await isAvailableCashAccount(
      config,
      paymentCashAccountId,
    );

    if (!hasCashAccount) {
      return NextResponse.json(
        {
          error:
            "Für das ausgewählte Konto konnte kein passendes Campai-Bankkonto gefunden werden.",
        },
        { status: 400 },
      );
    }

    paymentMethodPayload = {
      type: paymentMethodType,
      sepaCreditTransfer: {
        cashAccount: paymentCashAccountId,
        referenceId: createSepaReferenceId(),
        epcQRData: "",
        sepaMsgId: null,
      },
    };
  } else if (paymentMethodType) {
    paymentMethodPayload = { type: paymentMethodType };
  } else if (paidCashRegisterAccount) {
    paymentMethodPayload = { type: "cash" };
  }

  const payload = {
    ...prepared.payload,
    deliveryDateType: "service",
    deliveryDate: payloadDeliveryDate ?? undefined,
    // Bei Barzahlung markiert erst die Kassenzahlung die Rechnung als bezahlt.
    paid: paidCashRegisterAccount ? false : body.paid === true,
    paymentMethod: paymentMethodPayload,
  };

  const summary = `${existingInvoiceId ? "Rechnung geändert" : "Rechnung"} an ${prepared.payload.accountName || "?"} · ${prepared.payload.title}`;
  const log = (entry: {
    ok: boolean;
    warnings?: (string | undefined)[];
    campaiRef?: string | null;
    detail?: unknown;
  }) =>
    logResult({
      actor: user,
      area: "buchung",
      action: existingInvoiceId ? "invoice.update" : "invoice.create",
      summary,
      ...entry,
    });

  const endpoint = existingInvoiceId
    ? `${config.baseUrl}/receipts/invoice/${existingInvoiceId}`
    : `${config.baseUrl}/receipts/invoice`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": config.apiKey,
    },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    log({
      ok: false,
      campaiRef: existingInvoiceId,
      detail: { campaiStatus: response.status, campaiError: errorBody },
    });
    return NextResponse.json(
      {
        error:
          errorBody ||
          (existingInvoiceId
            ? "Campai request failed while updating invoice."
            : "Campai request failed while creating invoice."),
      },
      { status: response.status },
    );
  }

  const dataResponse = (await response.json().catch(() => null)) as
    | { _id?: string; id?: string }
    | null;

  const receiptId = dataResponse?._id ?? dataResponse?.id ?? existingInvoiceId ?? null;
  let noteWarning: string | undefined;

  if (!receiptId) {
    noteWarning =
      "Rechnung erstellt, aber Campai hat keine Receipt-ID zurückgegeben. Die Campai-Notizen konnten nicht angelegt werden.";
  } else {
    const noteResult = await addCampaiReceiptNotes({
      apiKey: config.apiKey,
      organizationId: config.organizationId,
      mandateId: config.mandateId,
      receiptId,
      contents: [creatorNote, internalNote],
    });

    if (!noteResult.ok) {
      noteWarning = `Rechnung erstellt, aber die Campai-Notizen konnten nicht gespeichert werden: ${noteResult.error}`;
    }
  }

  let paymentWarning: string | undefined;
  if (paidCashRegisterAccount) {
    if (!receiptId) {
      paymentWarning =
        "Die Barzahlung konnte nicht verbucht werden, weil Campai keine Receipt-ID zurückgegeben hat. Bitte die Zahlung in Campai erfassen.";
    } else {
      const paymentResult = await addCashRegisterPayment({
        config,
        receiptId,
        cashRegisterAccount: paidCashRegisterAccount,
        date: payloadReceiptDate,
      });
      if (!paymentResult.ok) {
        paymentWarning = `Rechnung erstellt, aber die Barzahlung konnte nicht verbucht werden: ${paymentResult.error} Bitte die Zahlung in Campai erfassen.`;
      }
    }
  }

  log({ ok: true, warnings: [noteWarning, paymentWarning], campaiRef: receiptId });
  return NextResponse.json({
    id: receiptId,
    noteWarning,
    paymentWarning,
  });
};
