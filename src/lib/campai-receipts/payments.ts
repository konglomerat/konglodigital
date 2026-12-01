import type { CampaiConfig } from "./config";
import { TRANSFER_PAYMENT_ACCOUNT } from "./transfer";

/**
 * Umbuchungsbeleg als bezahlt markieren — wie „Zahlung erfassen →
 * Transitkonto“ in Campai. Wirft nie: Der Beleg ist schon gebucht, ein Fehler
 * würde zum doppelten Absenden verleiten. Stattdessen kommt eine Warnung.
 */
export const payTransferReceipt = async ({
  config,
  receiptId,
  amount,
  date,
}: {
  config: CampaiConfig;
  receiptId: string;
  amount: number;
  date: string;
}): Promise<string | undefined> => {
  let reason: string;
  try {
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
          account: TRANSFER_PAYMENT_ACCOUNT,
          date,
        }),
        cache: "no-store",
      },
    );
    if (response.ok) return undefined;
    const body = await response.text().catch(() => "");
    reason = `HTTP ${response.status}${body ? `: ${body}` : ""}`;
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error);
  }
  return `Beleg ${receiptId} ist gebucht, konnte aber nicht als bezahlt markiert werden. Bitte in Campai prüfen und bei Bedarf die Zahlung mit dem Transitkonto erfassen. (${reason})`;
};
