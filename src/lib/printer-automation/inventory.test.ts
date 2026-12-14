import { afterEach, expect, it, vi } from "vitest";
import { checkDestination, deliverEntry } from "./inventory";

const entry = { id: "14c782d4-0dd4-40d1-8423-74dd8e4c4a0e", production_id: "job", resource_id: "clip", delta: 30 };
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("replays the same movement after a lost response and checks the receipt", async () => {
  vi.stubEnv("PRINTER_INVENTORY_TOKEN", "test");
  const request = vi
    .fn()
    .mockRejectedValueOnce(new Error("timeout"))
    .mockResolvedValueOnce(Response.json({ movement: { resourceId: "clip", delta: 30, balanceAfter: 42 } }))
    .mockResolvedValueOnce(Response.json({ movement: { resourceId: "wrong", delta: 30, balanceAfter: 42 } }));
  vi.stubGlobal("fetch", request);
  await expect(deliverEntry(entry)).rejects.toThrow("timeout");
  await deliverEntry(entry);
  const [url, init] = request.mock.calls[0];
  expect(url).toBe("https://inventory.paperlesspaper.de/api/v1/resources/clip/stock/movements");
  expect(init.headers["Idempotency-Key"]).toBe(entry.id);
  expect(request.mock.calls[1][1].headers).toEqual(init.headers);
  expect(request.mock.calls[1][1].body).toBe(init.body);
  expect(JSON.parse(init.body)).toMatchObject({ delta: 30, type: "receipt" });
  await expect(deliverEntry(entry)).rejects.toThrow("Unbestätigte");
});
it("refuses serialized resources and never sends requests without a token", async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ resource: { id: "clip" }, canManageStock: true, config: { trackingMode: "serialized" } }),
    );
  vi.stubGlobal("fetch", request);
  vi.stubEnv("PRINTER_INVENTORY_TOKEN", "");
  await expect(checkDestination("clip")).rejects.toThrow("Zugang");
  expect(request).not.toHaveBeenCalled();
  vi.stubEnv("PRINTER_INVENTORY_TOKEN", "test");
  await expect(checkDestination("clip")).rejects.toThrow("Mengenbuchung");
});
