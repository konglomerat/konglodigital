import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const mocks = vi.hoisted(() => ({
  products: [] as unknown[],
  loadProducts: vi.fn(),
  smtp: true,
  siteUrl: "https://digital.konglomerat.org",
  mail: vi.fn(),
  productIds: vi.fn(),
  pending: vi.fn(),
  claim: vi.fn(),
  release: vi.fn(),
}));

vi.mock("@/lib/smtp-mail", () => ({ isSmtpConfigured: () => mocks.smtp }));
vi.mock("./mails", () => ({ mailWaitlistAvailable: mocks.mail }));
vi.mock("./orders", () => ({ siteUrl: () => mocks.siteUrl }));
vi.mock("./products", () => ({ loadShopProductsFresh: mocks.loadProducts }));
vi.mock("./store", () => ({
  claimWaitlistEntry: mocks.claim,
  listPendingWaitlistForProduct: mocks.pending,
  listPendingWaitlistProductIds: mocks.productIds,
  releaseWaitlistEntry: mocks.release,
}));

import type { ShopProduct } from "./types";
import {
  notifyAvailableWaitlists,
  notifyWaitlist,
  requestWaitlistCheck,
} from "./waitlist";

const product = (overrides: Partial<ShopProduct> = {}) =>
  ({
    id: "1",
    slug: "bogen",
    title: "Bogen",
    status: "available",
    priceCents: 2500,
    stock: 5,
    remaining: 5,
    ...overrides,
  }) as ShopProduct;

const entry = (id: string) => ({ id, email: `${id}@example.org`, variants: [] });

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.smtp = true;
  mocks.siteUrl = "https://digital.konglomerat.org";
  mocks.loadProducts.mockImplementation(async () => mocks.products);
  mocks.claim.mockResolvedValue("2026-11-30T12:00:00.000Z");
  mocks.release.mockResolvedValue(undefined);
  mocks.productIds.mockResolvedValue(new Set(["1"]));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("notifyAvailableWaitlists", () => {
  it("mails waiting people once the product can be ordered", async () => {
    mocks.products = [product()];
    mocks.pending.mockResolvedValue([entry("a"), entry("b")]);
    expect(await notifyAvailableWaitlists()).toEqual({ sent: 2, failed: 0 });
    expect(mocks.mail.mock.calls[0].slice(2)).toEqual([
      "https://digital.konglomerat.org/shop/bogen",
    ]);
  });

  it.each([
    ["coming soon", { status: "soon" as const }],
    ["without a price", { priceCents: null }],
    ["out of stock", { remaining: 0 }],
  ])("stays quiet while the product is %s", async (_label, overrides) => {
    mocks.products = [product(overrides)];
    expect(await notifyAvailableWaitlists()).toEqual({ sent: 0, failed: 0 });
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it("does not ask the CMS when nobody is waiting", async () => {
    mocks.productIds.mockResolvedValue(new Set());
    await notifyAvailableWaitlists();
    expect(mocks.loadProducts).not.toHaveBeenCalled();
  });

  it("waits before retrying a failed mail", async () => {
    vi.useFakeTimers();
    mocks.products = [product()];
    mocks.pending.mockResolvedValue([entry("retry")]);
    mocks.mail.mockRejectedValueOnce(new Error("smtp"));
    expect(await notifyAvailableWaitlists()).toEqual({ sent: 0, failed: 1 });
    expect(await notifyAvailableWaitlists()).toEqual({ sent: 0, failed: 0 });
    vi.advanceTimersByTime(50 * 60_000 + 1);
    expect(await notifyAvailableWaitlists()).toEqual({ sent: 1, failed: 0 });
  });
});

describe("notifyWaitlist", () => {
  it("skips entries another server already claimed", async () => {
    mocks.pending.mockResolvedValue([entry("a")]);
    mocks.claim.mockResolvedValue(null);
    expect(await notifyWaitlist(product())).toEqual({ sent: 0, failed: 0 });
    expect(mocks.mail).not.toHaveBeenCalled();
  });

  it("releases a failed entry and carries on with the next one", async () => {
    mocks.pending.mockResolvedValue([entry("x"), entry("y")]);
    mocks.mail.mockRejectedValueOnce(new Error("smtp"));
    expect(await notifyWaitlist(product())).toEqual({ sent: 1, failed: 1 });
    expect(mocks.release).toHaveBeenCalledExactlyOnceWith("x", "2026-11-30T12:00:00.000Z");
  });
});

describe("requestWaitlistCheck", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.now() + 24 * 60 * 60_000 });
    mocks.productIds.mockResolvedValue(new Set());
  });

  it("waits for the CMS to commit and combines several requests", async () => {
    requestWaitlistCheck();
    requestWaitlistCheck();
    await vi.advanceTimersByTimeAsync(4_900);
    expect(mocks.productIds).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(mocks.productIds).toHaveBeenCalledTimes(1);

    // Gleich danach noch eine: erst nach dem Mindestabstand, aber nicht verloren.
    requestWaitlistCheck();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(mocks.productIds).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(mocks.productIds).toHaveBeenCalledTimes(2);
  });

  it("checks again when a request arrives during a running check", async () => {
    let finish: (value: Set<string>) => void = () => {};
    mocks.productIds.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    vi.setSystemTime(Date.now() + 60_000);
    requestWaitlistCheck();
    await vi.advanceTimersByTimeAsync(5_000);
    requestWaitlistCheck();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mocks.productIds).toHaveBeenCalledTimes(1);
    finish(new Set());
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.productIds).toHaveBeenCalledTimes(2);
  });

  it("does nothing without SMTP", async () => {
    mocks.smtp = false;
    requestWaitlistCheck();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(mocks.productIds).not.toHaveBeenCalled();
  });
});
