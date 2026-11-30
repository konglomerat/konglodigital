import type { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/access/server", () => ({
  costCenterForbiddenResponse: vi.fn(),
  forbiddenResponse: vi.fn(),
  getBuchhaltungRouteAccess: vi.fn(async () => ({
    ok: true,
    user: { id: "user-1" },
    allowedCostCenters: ["57"],
  })),
}));
vi.mock("@/lib/campai-debtors", () => ({
  validateDebtorAddressForAmount: vi.fn(),
}));
vi.mock("./notes", () => ({ writeReceiptNotes: vi.fn() }));

import { handleCashReceipt } from "./cash-receipt";

const FILE_ID = "3f0c8f0e-58a5-4c1c-9d0e-0a6d3c5b7a11";
const UPLOAD_URL = "https://storage.example.test/upload";
const PDF = "%PDF-1.3 Eigenbeleg";

const book = (overrides: Record<string, unknown> = {}) =>
  handleCashReceipt(
    {
      json: async () => ({
        description: "Parkticket",
        transactionDate: "2026-11-30",
        receiptNumber: "EGB261130120000",
        counterpartyAccount: 70001,
        counterpartyName: "Parkhaus",
        expense: "12,50",
        costCenter2: "57",
        requireReceiptFile: true,
        receiptFileBase64: Buffer.from(PDF).toString("base64"),
        receiptFileName: "eigenbeleg-2026-11-30.pdf",
        receiptFileContentType: "application/pdf",
        ...overrides,
      }),
    } as unknown as NextRequest,
    "expense",
  );

describe("handleCashReceipt mit Eigenbeleg", () => {
  let uploadWorks: boolean;
  let uploaded: { body: string; type: string } | null;
  let bookings: Record<string, unknown>[];

  beforeEach(() => {
    uploadWorks = true;
    uploaded = null;
    bookings = [];
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubEnv("CAMPAI_API_KEY", "test");
    vi.stubEnv("CAMPAI_ORGANIZATION_ID", "org");
    vi.stubEnv("CAMPAI_MANDATE_ID", "mandate");
    vi.stubEnv("CAMPAI_ACCOUNT", "63000");
    vi.stubEnv("CAMPAI_EXPENSE_ACCOUNT", "63000");
    vi.stubEnv("CAMPAI_RECEIPT_FILE_UPLOAD_ENDPOINT", "");
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.endsWith("/receipts/expense")) {
        bookings.push(JSON.parse(String(init?.body)));
        return Response.json({ _id: "receipt-1" });
      }
      if (!uploadWorks) return new Response("kaputt", { status: 500 });
      if (url.endsWith("/misc/storage/uploadUrl")) {
        return Response.json({ id: FILE_ID, url: UPLOAD_URL });
      }
      if (url === UPLOAD_URL && init?.method === "PUT") {
        const blob = init.body as Blob;
        uploaded = { body: await blob.text(), type: blob.type };
        return new Response(null, { status: 200 });
      }
      throw new Error(`Unerwarteter Aufruf: ${url}`);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("hängt das hochgeladene PDF an genau diese Ausgabe", async () => {
    const response = await book();

    expect(response.status).toBe(200);
    expect(uploaded).toEqual({ body: PDF, type: "application/pdf" });
    expect(bookings).toHaveLength(1);
    expect(bookings[0]).toMatchObject({
      receiptFileId: FILE_ID,
      receiptFileName: "eigenbeleg-2026-11-30.pdf",
      receiptNumber: "EGB261130120000",
      totalGrossAmount: 1250,
    });
  });

  it("bucht nichts, wenn der Upload fehlschlägt", async () => {
    uploadWorks = false;
    expect((await book()).status).toBe(502);
    expect(bookings).toHaveLength(0);
  });

  it("bucht nichts, wenn das PDF fehlt", async () => {
    expect((await book({ receiptFileBase64: "" })).status).toBe(502);
    expect(bookings).toHaveLength(0);
  });

  it("bucht normale Belege weiterhin mit Warnung", async () => {
    uploadWorks = false;
    const response = await book({ requireReceiptFile: false });

    expect(response.status).toBe(200);
    expect((await response.json()).uploadWarning).toBeTruthy();
    expect(bookings).toHaveLength(1);
    expect(bookings[0]).not.toHaveProperty("receiptFileId");
  });
});
