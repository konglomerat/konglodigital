// Gemeinsame Regeln für Rechnungen und Angebote. Reine Funktionen ohne Netz —
// sie laufen im Formular, in der Live-Vorschau und auf dem Server.
import { computeReceiptTotals } from "@/lib/receipt-edit";

export type SalesDocumentKind = "invoice" | "offer";

export type SalesTaxRate = "0" | "7" | "19";

/** Frist, wenn niemand eine andere wählt — wie bisher auf dem Server. */
export const DEFAULT_DUE_DAYS = 14;

const decimalPattern = /^\d+(?:,\d{1,2})?$/;

const parseDecimal = (value: string): number | null => {
  if (!decimalPattern.test(value)) return null;
  const parsed = Number.parseFloat(value.replace(",", "."));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

export const parseQuantity = (value: string): number | null =>
  parseDecimal(value.trim().replace(".", ","));

export const parseEuroToCents = (value: string): number | null => {
  const parsed = parseDecimal(value.trim());
  return parsed === null ? null : Math.round(parsed * 100);
};

export const formatEuro = (cents: number): string =>
  `${(cents / 100).toLocaleString("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;

/** YYYY-MM-DD plus n Tage; leer, wenn das Datum nicht stimmt. */
export const addDays = (isoDate: string, days: number): string => {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** YYYY-MM-DD → TT.MM.JJJJ */
export const formatIsoDate = (isoDate: string): string => {
  const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "";
};

/**
 * Campais Angebotsvorlage druckt kein Gültigkeitsdatum, nur die Anmerkung
 * unter den Summen. Deshalb steht es dort.
 */
export const offerValidityNote = (dueDate: string): string =>
  `Dieses Angebot gilt bis zum ${formatIsoDate(dueDate)}.`;

export type SalesTotalsPosition = {
  quantity: number;
  unitAmount: number;
  taxRate: SalesTaxRate;
};

export type SalesTotals = {
  net: number;
  gross: number;
  /** Je Steuersatz über 0 %, der höchste zuerst — so druckt ihn Campai. */
  taxes: { rate: number; amount: number }[];
};

const TAX_RATES = new Map([
  ["0", 0],
  ["7", 7],
  ["19", 19],
]);

/** Summen wie auf dem Campai-PDF: je Steuersatz gerundet, nicht je Zeile. */
export const computeSalesTotals = (
  positions: SalesTotalsPosition[],
  isNet: boolean,
): SalesTotals => {
  const taxes: SalesTotals["taxes"] = [];
  let net = 0;
  let gross = 0;

  for (const taxRate of ["19", "7", "0"] as const) {
    const group = positions.filter((position) => position.taxRate === taxRate);
    if (group.length === 0) continue;
    const totals = computeReceiptTotals({
      type: "invoice",
      isNet,
      positions: group.map((position) => ({
        quantity: position.quantity,
        unitAmount: position.unitAmount,
        taxCode: position.taxRate,
      })),
      rateByCode: TAX_RATES,
    });
    net += totals.net;
    gross += totals.gross;
    if (taxRate !== "0") {
      taxes.push({ rate: Number(taxRate), amount: totals.tax });
    }
  }

  return { net, gross, taxes };
};
