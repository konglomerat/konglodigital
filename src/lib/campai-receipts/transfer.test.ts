import { describe, expect, it } from "vitest";

import { ALL_SCOPES } from "@/lib/access/access";
import {
  canBookCashReceipt,
  TRANSFER_CREDITOR_ACCOUNT,
  TRANSFER_DEBTOR_ACCOUNT,
  TRANSFER_SETTLEMENT_ACCOUNT,
} from "@/lib/campai-receipts/transfer";

const FORUM = ["73"];

const expenseLeg = (sender: number | null, receiver: number | null) => ({
  direction: "expense" as const,
  counterpartyAccount: TRANSFER_CREDITOR_ACCOUNT,
  positionAccount: TRANSFER_SETTLEMENT_ACCOUNT,
  costCenter2: sender,
  transferCostCenter2: receiver,
});

const revenueLeg = (sender: number | null, receiver: number | null) => ({
  direction: "revenue" as const,
  counterpartyAccount: TRANSFER_DEBTOR_ACCOUNT,
  positionAccount: TRANSFER_SETTLEMENT_ACCOUNT,
  costCenter2: receiver,
  transferCostCenter2: sender,
});

describe("canBookCashReceipt", () => {
  it.each([
    ["vom eigenen Bereich an die Basis", 731, 50, true],
    ["von der Basis an den eigenen Bereich", 50, 731, true],
    ["innerhalb des eigenen Bereichs", 73, 731, true],
    ["zwischen zwei fremden Bereichen", 50, 57, false],
  ])("entscheidet beide Buchungen gleich: %s", (_, sender, receiver, ok) => {
    expect(canBookCashReceipt(expenseLeg(sender, receiver), FORUM)).toBe(ok);
    expect(canBookCashReceipt(revenueLeg(sender, receiver), FORUM)).toBe(ok);
  });

  it("verlangt auf der fremden Seite eine Kostenstelle", () => {
    expect(canBookCashReceipt(revenueLeg(73, null), FORUM)).toBe(false);
  });

  it("sperrt fremde Kostenstellen bei normalen Belegen", () => {
    const transfer = revenueLeg(73, 50);
    expect(
      canBookCashReceipt({ ...transfer, positionAccount: null }, FORUM),
    ).toBe(false);
    expect(
      canBookCashReceipt({ ...transfer, counterpartyAccount: 100001 }, FORUM),
    ).toBe(false);
    expect(
      canBookCashReceipt({ ...transfer, direction: "expense" }, FORUM),
    ).toBe(false);
    expect(
      canBookCashReceipt({ ...transfer, transferCostCenter2: null }, FORUM),
    ).toBe(false);
  });

  it("erlaubt globaler Buchhaltung alles", () => {
    expect(canBookCashReceipt(revenueLeg(50, 57), ALL_SCOPES)).toBe(true);
    expect(canBookCashReceipt(expenseLeg(null, null), ALL_SCOPES)).toBe(true);
  });
});
