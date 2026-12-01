/**
 * Bankdaten eines Campai-Geldkontos. Seit dem Update vom 2026-12-01 stehen
 * IBAN und BIC in `bankDetails` (Typ „eu“), nicht mehr direkt am Konto.
 */
export type CampaiBankDetails = {
  type?: string;
  iban?: string | null;
  bic?: string | null;
} | null;

export const readCampaiBankDetails = (account: {
  bankDetails?: CampaiBankDetails;
}) => ({
  iban: account.bankDetails?.iban?.trim() ?? "",
  bic: account.bankDetails?.bic?.trim() ?? "",
});
