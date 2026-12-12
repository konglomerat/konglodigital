// completePaypalOrder und cancelUnpaidPaypalOrder gegen nachgebildetes
// PayPal und eine Bestellung im Speicher.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const paypal = vi.hoisted(() => ({
  settlePaypalOrder: vi.fn(),
  getPaypalOrder: vi.fn(),
  findPaypalCapture: vi.fn(),
}));
const db = vi.hoisted(() => ({ order: null as Record<string, unknown> | null }));

vi.mock("./paypal", () => paypal);
vi.mock("./products", () => ({}));
vi.mock("./campai", () => ({
  ensureShopInvoice: async (order: unknown) => order,
  ensureShopPaypalPayment: async (order: unknown) => order,
}));
vi.mock("./mails", () => ({
  mailShopTeam: vi.fn(async () => null),
  mailOrderCancelled: vi.fn(async () => null),
  mailOrderConfirmation: vi.fn(async () => null),
}));
vi.mock("./store", () => ({
  historyEntry: (action: string) => ({ at: "now", by: "system", action }),
  getOrder: async () => db.order,
  updateOrder: async (
    _id: string,
    patch: Record<string, unknown>,
    options: { onlyIfStatus?: string[] } = {},
  ) => {
    if (!db.order) return null;
    if (options.onlyIfStatus && !options.onlyIfStatus.includes(String(db.order.status))) return null;
    db.order = { ...db.order, ...patch };
    return db.order;
  },
}));

import { cancelUnpaidPaypalOrder, completePaypalOrder } from "./orders";
import type { ShopOrder } from "./types";

const baseOrder = (overrides: Partial<ShopOrder> = {}): ShopOrder =>
  ({
    id: "o1",
    number: "SB-2026-001",
    publicToken: "tok",
    status: "awaiting_payment",
    paymentMethod: "paypal",
    paypalOrderId: "PP1",
    paypalCaptureId: null,
    totalCents: 2500,
    discountCents: 0,
    couponCode: null,
    items: [],
    campai: {},
    history: [],
    ...overrides,
  }) as ShopOrder;

const tasks: Array<() => Promise<unknown>> = [];
const runAfter = (task: () => Promise<unknown>) => {
  tasks.push(task);
};

beforeEach(() => {
  vi.clearAllMocks();
  tasks.length = 0;
  db.order = null;
});

describe("completePaypalOrder", () => {
  it("merkt sich eine geprüfte Zahlung, damit die Reservierung nicht verfällt", async () => {
    db.order = baseOrder();
    paypal.settlePaypalOrder.mockResolvedValue({ status: "pending", captureId: "CAP1" });
    const result = await completePaypalOrder(baseOrder(), runAfter);
    expect(result.status).toBe("pending");
    expect(db.order?.paypalCaptureId).toBe("CAP1");
    expect(db.order?.status).toBe("awaiting_payment");
  });

  it("schließt mit dem Capture aus dem Webhook ab, ohne PayPal zu fragen", async () => {
    db.order = baseOrder({ paypalCaptureId: "CAP1" });
    const result = await completePaypalOrder(baseOrder({ paypalCaptureId: "CAP1" }), runAfter, {
      status: "completed",
      captureId: "CAP1",
      amountCents: 2500,
    });
    expect(result.status).toBe("paid");
    expect(db.order?.status).toBe("paid");
    expect(paypal.settlePaypalOrder).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(1);
  });

  it("zieht eine stornierte Bestellung nie ein", async () => {
    db.order = baseOrder({ status: "cancelled" });
    paypal.getPaypalOrder.mockResolvedValue({ id: "PP1", status: "APPROVED" });
    paypal.findPaypalCapture.mockReturnValue(null);
    const result = await completePaypalOrder(baseOrder({ status: "cancelled" }), runAfter);
    expect(result.status).toBe("failed");
    expect(paypal.settlePaypalOrder).not.toHaveBeenCalled();
    expect(db.order?.status).toBe("cancelled");
  });

  it("nimmt Geld, das trotz Storno ankam, und markiert bezahlt", async () => {
    db.order = baseOrder({ status: "cancelled" });
    paypal.getPaypalOrder.mockResolvedValue({ id: "PP1" });
    paypal.findPaypalCapture.mockReturnValue({ status: "completed", captureId: "CAP9", amountCents: 2500 });
    const result = await completePaypalOrder(baseOrder({ status: "cancelled" }), runAfter);
    expect(result.status).toBe("paid");
    expect(db.order?.status).toBe("paid");
  });
});

describe("cancelUnpaidPaypalOrder", () => {
  it("storniert, wenn bei PayPal nichts eingezogen wurde", async () => {
    db.order = baseOrder();
    paypal.getPaypalOrder.mockResolvedValue({ id: "PP1", status: "PAYER_ACTION_REQUIRED" });
    paypal.findPaypalCapture.mockReturnValue(null);
    const result = await cancelUnpaidPaypalOrder(baseOrder(), "Bei PayPal abgebrochen", runAfter);
    expect(result.status).toBe("cancelled");
    expect(db.order?.status).toBe("cancelled");
  });

  it("schließt ab statt zu stornieren, wenn doch schon Geld da ist", async () => {
    db.order = baseOrder();
    paypal.getPaypalOrder.mockResolvedValue({ id: "PP1" });
    paypal.findPaypalCapture.mockReturnValue({ status: "completed", captureId: "CAP1", amountCents: 2500 });
    const result = await cancelUnpaidPaypalOrder(baseOrder(), "Bei PayPal abgebrochen", runAfter);
    expect(result.status).toBe("paid");
    expect(db.order?.status).toBe("paid");
  });

  it("storniert nichts, wenn PayPal nicht antwortet", async () => {
    db.order = baseOrder();
    paypal.getPaypalOrder.mockRejectedValue(new Error("HTTP 503"));
    await expect(cancelUnpaidPaypalOrder(baseOrder(), "x", runAfter)).rejects.toThrow();
    expect(db.order?.status).toBe("awaiting_payment");
  });

  it("lässt bezahlte und Vorkasse-Bestellungen in Ruhe", async () => {
    for (const order of [baseOrder({ status: "paid" }), baseOrder({ paymentMethod: "vorkasse" })]) {
      db.order = order;
      const result = await cancelUnpaidPaypalOrder(order, "x", runAfter);
      expect(result.status).toBe("unchanged");
    }
    expect(paypal.getPaypalOrder).not.toHaveBeenCalled();
  });
});
