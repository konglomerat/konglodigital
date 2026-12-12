import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-30T12:00:00Z");

const db = vi.hoisted(() => ({ orders: [] as Array<Record<string, unknown>> }));
const campai = vi.hoisted(() => ({ left: 2500 as number | null }));
const mails = vi.hoisted(() => ({
  mailPaymentReminder: vi.fn(async () => null),
  mailOrderCancelled: vi.fn(async () => null),
  mailShopTeam: vi.fn(async () => null),
}));

vi.mock("@/lib/smtp-mail", () => ({ isSmtpConfigured: () => true }));
vi.mock("./campai", () => ({ loadShopInvoiceAmountLeft: async () => campai.left }));
vi.mock("./mails", () => mails);
vi.mock("./waitlist", () => ({ requestWaitlistCheck: vi.fn() }));
vi.mock("./orders", () => ({
  reconcileVorkasseOrders: async () => [],
  orderUrl: () => "https://example.org/o",
  describeOrderForTeam: () => "",
}));
vi.mock("./store", () => {
  const find = (id: string) => db.orders.find((order) => order.id === id);
  return {
    historyEntry: (action: string) => ({ action }),
    listAwaitingVorkasseOrders: async () => db.orders.filter((order) => order.status === "awaiting_payment"),
    claimPaymentReminder: async (id: string) => {
      const order = find(id);
      if (!order || order.paymentRemindedAt) return null;
      order.paymentRemindedAt = new Date(NOW).toISOString();
      return { ...order };
    },
    releasePaymentReminder: async (id: string) => {
      const order = find(id);
      if (order) order.paymentRemindedAt = null;
    },
    updateOrder: async (id: string, patch: Record<string, unknown>, options: { onlyIfStatus?: string[] } = {}) => {
      const order = find(id);
      if (!order) return null;
      if (options.onlyIfStatus && !options.onlyIfStatus.includes(String(order.status))) return null;
      Object.assign(order, patch);
      return { ...order };
    },
  };
});

import { processOverdueVorkasseOrders } from "./overdue";

const order = (id: string, ageDays: number, extra: Record<string, unknown> = {}) => ({
  id,
  number: id,
  status: "awaiting_payment",
  paymentMethod: "vorkasse",
  createdAt: new Date(NOW - ageDays * DAY).toISOString(),
  paymentRemindedAt: null,
  campai: { invoiceId: "inv" },
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  campai.left = 2500;
});

describe("Überfällige Vorkasse", () => {
  it("erinnert einen Tag nach dem Zahlungsziel, einmal", async () => {
    db.orders = [order("fresh", 10), order("due", 16)];
    expect(await processOverdueVorkasseOrders(NOW)).toEqual({ reminded: 1, cancelled: 0 });
    expect(mails.mailPaymentReminder).toHaveBeenCalledTimes(1);
    expect(await processOverdueVorkasseOrders(NOW)).toEqual({ reminded: 0, cancelled: 0 });
  });

  it("gibt die Erinnerung frei, wenn die Mail scheitert", async () => {
    db.orders = [order("due", 16)];
    mails.mailPaymentReminder.mockRejectedValueOnce(new Error("SMTP"));
    expect(await processOverdueVorkasseOrders(NOW)).toEqual({ reminded: 0, cancelled: 0 });
    expect(db.orders[0].paymentRemindedAt).toBeNull();
  });

  it("storniert erst nach der Nachfrist und nur, wenn Campai noch offen meldet", async () => {
    const reminded = (days: number) => new Date(NOW - days * DAY).toISOString();
    db.orders = [
      order("waiting", 25, { paymentRemindedAt: reminded(3) }),
      order("over", 25, { paymentRemindedAt: reminded(8) }),
    ];
    expect(await processOverdueVorkasseOrders(NOW)).toEqual({ reminded: 0, cancelled: 1 });
    expect(db.orders.find((entry) => entry.id === "over")?.status).toBe("cancelled");
    expect(db.orders.find((entry) => entry.id === "waiting")?.status).toBe("awaiting_payment");
    expect(mails.mailOrderCancelled).toHaveBeenCalledTimes(1);
  });

  it("storniert nicht, wenn Campai nicht antwortet oder es keine Rechnung gibt", async () => {
    const remindedAt = new Date(NOW - 8 * DAY).toISOString();
    campai.left = null;
    db.orders = [
      order("noanswer", 25, { paymentRemindedAt: remindedAt }),
      order("noinvoice", 25, { paymentRemindedAt: remindedAt, campai: {} }),
    ];
    expect(await processOverdueVorkasseOrders(NOW)).toEqual({ reminded: 0, cancelled: 0 });
  });
});
