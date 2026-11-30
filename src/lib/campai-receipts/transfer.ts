// Vereinsinterne Umbuchungen: eine Ausgabe beim Sender und eine Einnahme beim
// Empfänger, beide über das Verrechnungskonto. Rein und ohne
// Server-Abhängigkeit — Formular und API teilen sich das.
import {
  type AllowedCostCenters,
  isCostCenterAllowed,
} from "@/lib/buchhaltung-werkbereiche";

export const TRANSFER_SETTLEMENT_ACCOUNT = 14980;
export const TRANSFER_CREDITOR_ACCOUNT = 700015;
export const TRANSFER_DEBTOR_ACCOUNT = 100513;

type CashReceiptCostCenters = {
  direction: "expense" | "revenue";
  counterpartyAccount: number;
  positionAccount: number | null;
  costCenter2: number | null;
  /** Bei Umbuchungen die Kostenstelle 2 der Gegenseite. */
  transferCostCenter2: number | null;
};

const isTransferReceipt = ({
  direction,
  counterpartyAccount,
  positionAccount,
}: CashReceiptCostCenters): boolean =>
  positionAccount === TRANSFER_SETTLEMENT_ACCOUNT &&
  counterpartyAccount ===
    (direction === "expense"
      ? TRANSFER_CREDITOR_ACCOUNT
      : TRANSFER_DEBTOR_ACCOUNT);

/**
 * Normale Belege nur auf eigene Kostenstellen. Bei Umbuchungen darf eine Seite
 * fremd sein (z. B. Overhead an die Basis), solange die andere eine eigene
 * ist. Beide Buchungen kommen so zum selben Ergebnis — es bleibt keine halbe
 * Umbuchung übrig.
 */
export const canBookCashReceipt = (
  receipt: CashReceiptCostCenters,
  allowed: AllowedCostCenters,
): boolean =>
  isCostCenterAllowed(receipt.costCenter2, allowed) ||
  (receipt.costCenter2 !== null &&
    isTransferReceipt(receipt) &&
    isCostCenterAllowed(receipt.transferCostCenter2, allowed));
