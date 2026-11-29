// Gemeinsame Bausteine für Rechnungen an Nicht-Mitglieder (Volkshaus-Buchungen,
// Shop-Bestellungen): Debitor finden oder anlegen, 19-%-Steuercode ermitteln.
import "server-only";

import { buildDebtorPayload } from "@/lib/campai-debtors";

export class CampaiSalesConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CampaiSalesConfigurationError";
  }
}

type CampaiAccess = { apiKey: string; baseUrl: string };

export type SalesDebtorInput = {
  /** Name auf der Rechnung: Organisation oder Person. */
  name: string;
  type: "business" | "person";
  email: string;
  address: {
    zip: string;
    city: string;
    addressLine: string;
    /** z. B. Ansprechperson bei Organisationen. */
    details1?: string;
  };
};

/**
 * Sucht einen Debitor mit genau dieser E-Mail und genau diesem Namen. Eine
 * E-Mail allein reicht nicht: Familien oder Vereine teilen sich Adressen.
 */
export const findDebtorByEmailAndName = async ({
  apiKey,
  baseUrl,
  email,
  name,
}: CampaiAccess & { email: string; name: string }) => {
  const response = await fetch(`${baseUrl}/finance/accounts/debtors/list`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": apiKey,
    },
    body: JSON.stringify({ searchTerm: email, limit: 20 }),
    cache: "no-store",
  });

  if (!response.ok) {
    return null;
  }

  const payload = (await response.json().catch(() => null)) as {
    debtors?: Array<{
      account?: number;
      email?: string;
      name?: string;
    }>;
  } | null;

  return (
    payload?.debtors?.find(
      (debtor) =>
        typeof debtor.account === "number" &&
        debtor.email?.trim().toLowerCase() === email.trim().toLowerCase() &&
        debtor.name?.trim() === name.trim(),
    )?.account ?? null
  );
};

export const createSalesDebtor = async ({
  apiKey,
  baseUrl,
  debtor,
}: CampaiAccess & { debtor: SalesDebtorInput }) => {
  const parsed = buildDebtorPayload({
    name: debtor.name,
    type: debtor.type,
    email: debtor.email,
    receiptSendMethod: "email",
    paymentMethodType: "sepaCreditTransfer",
    address: {
      country: "DE",
      zip: debtor.address.zip,
      city: debtor.address.city,
      addressLine: debtor.address.addressLine,
      details1: debtor.address.details1,
    },
  });

  if (!parsed.ok) {
    throw new Error(parsed.error);
  }

  const response = await fetch(`${baseUrl}/finance/accounts/debtors`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": apiKey,
    },
    body: JSON.stringify(parsed.payload),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      body ||
        `Campai-Debitor konnte nicht erstellt werden (HTTP ${response.status}).`,
    );
  }

  const payload = (await response.json().catch(() => null)) as {
    account?: number;
  } | null;
  if (!payload?.account) {
    throw new Error(
      "Campai hat für den neuen Debitor kein Konto zurückgegeben.",
    );
  }
  return payload.account;
};

/** Ist der Debitor in Campai gesperrt, darf keine neue Rechnung an ihn gehen. */
export const isDebtorBlocked = async ({
  apiKey,
  baseUrl,
  account,
}: CampaiAccess & { account: number }) => {
  const response = await fetch(
    `${baseUrl}/finance/accounts/debtors/${account}`,
    {
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      cache: "no-store",
    },
  );
  if (!response.ok) return false;
  const payload = (await response.json().catch(() => null)) as {
    blockedAt?: string | null;
  } | null;
  return Boolean(payload?.blockedAt);
};

export const resolveTaxCode19 = async ({
  apiKey,
  organizationId,
}: {
  apiKey: string;
  organizationId: string;
}) => {
  const configured = process.env.CAMPAI_TAX_CODE_19?.trim();
  if (configured) {
    return configured;
  }

  const response = await fetch(
    `https://cloud.campai.com/api/${organizationId}/finance/accounting/accountingPlan`,
    {
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
      },
      cache: "no-store",
    },
  );
  if (!response.ok) {
    throw new CampaiSalesConfigurationError(
      "Der Campai-Steuercode für 19 % Umsatzsteuer konnte nicht ermittelt werden.",
    );
  }

  const payload = (await response.json().catch(() => null)) as {
    taxes?: Array<{
      type?: string;
      code?: string;
      rate?: number;
      builtIn?: boolean;
    }>;
  } | null;
  const matching = (payload?.taxes ?? []).filter(
    (tax) =>
      tax.type === "vat" &&
      tax.rate === 19 &&
      typeof tax.code === "string" &&
      tax.code.trim(),
  );
  const selected =
    matching.find((tax) => tax.builtIn === true) ?? matching[0] ?? null;
  if (!selected?.code) {
    throw new CampaiSalesConfigurationError(
      "In Campai wurde kein Steuercode für 19 % Umsatzsteuer gefunden.",
    );
  }
  return selected.code.trim();
};
