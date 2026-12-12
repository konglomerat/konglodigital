import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { findPaypalCapture, settlePaypalOrder } from "./paypal";

type Call = { url: string; method: string };

const respond = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

let calls: Call[] = [];
let orderBody: unknown;
let captureBody: { status: number; body: unknown };

beforeEach(() => {
  vi.stubEnv("PAYPAL_CLIENT_ID", "id");
  vi.stubEnv("PAYPAL_CLIENT_SECRET", "secret");
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.endsWith("/v1/oauth2/token")) return respond(200, { access_token: "t", expires_in: 3600 });
      if (url.endsWith("/capture")) return respond(captureBody.status, captureBody.body);
      return orderBody === null ? respond(404, {}) : respond(200, orderBody);
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const order = (status: string, captures: Array<{ id: string; status: string; value?: string }> = []) => ({
  id: "PP1",
  status,
  purchase_units: [
    {
      payments: {
        captures: captures.map((capture) => ({
          id: capture.id,
          status: capture.status,
          amount: { value: capture.value ?? "25.00" },
        })),
      },
    },
  ],
});

const captureCalls = () => calls.filter((call) => call.url.endsWith("/capture"));

describe("PayPal abschließen", () => {
  it("nimmt ein vorhandenes, inzwischen abgeschlossenes Capture, ohne neu einzuziehen", async () => {
    // Erst „pending“, dann von PayPal freigegeben: Ein zweiter Capture-Aufruf
    // bekäme wegen der Idempotenz die alte „pending“-Antwort zurück.
    orderBody = order("COMPLETED", [{ id: "CAP1", status: "COMPLETED" }]);
    await expect(settlePaypalOrder("PP1")).resolves.toEqual({
      status: "completed",
      captureId: "CAP1",
      amountCents: 2500,
    });
    expect(captureCalls()).toHaveLength(0);
  });

  it("meldet eine noch geprüfte Zahlung mit Capture-ID", async () => {
    orderBody = order("COMPLETED", [{ id: "CAP1", status: "PENDING" }]);
    await expect(settlePaypalOrder("PP1")).resolves.toEqual({ status: "pending", captureId: "CAP1" });
    expect(captureCalls()).toHaveLength(0);
  });

  it("zieht nur eine freigegebene Order ohne Capture ein", async () => {
    orderBody = order("APPROVED");
    captureBody = { status: 201, body: order("COMPLETED", [{ id: "CAP2", status: "COMPLETED", value: "12.34" }]) };
    await expect(settlePaypalOrder("PP1")).resolves.toEqual({
      status: "completed",
      captureId: "CAP2",
      amountCents: 1234,
    });
    expect(captureCalls()).toHaveLength(1);
  });

  it("zieht nicht ein, solange die Kundschaft nicht freigegeben hat", async () => {
    orderBody = order("PAYER_ACTION_REQUIRED");
    await expect(settlePaypalOrder("PP1")).resolves.toEqual({ status: "not_approved" });
    expect(captureCalls()).toHaveLength(0);
  });

  it("behandelt eine bei PayPal unbekannte Order als nicht freigegeben", async () => {
    orderBody = null;
    await expect(settlePaypalOrder("PP1")).resolves.toEqual({ status: "not_approved" });
  });

  it("meldet eine abgelehnte Karte", async () => {
    orderBody = order("APPROVED");
    captureBody = { status: 422, body: { details: [{ issue: "INSTRUMENT_DECLINED" }] } };
    await expect(settlePaypalOrder("PP1")).resolves.toMatchObject({ status: "failed" });
  });

  it("bevorzugt ein abgeschlossenes Capture vor einem abgelehnten", () => {
    expect(
      findPaypalCapture(
        order("COMPLETED", [
          { id: "A", status: "DECLINED" },
          { id: "B", status: "COMPLETED" },
        ]),
      ),
    ).toMatchObject({ status: "completed", captureId: "B" });
  });
});
