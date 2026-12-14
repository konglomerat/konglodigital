import { NextRequest } from "next/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST } from "./route";

const mock = vi.hoisted(() => ({
  control: vi.fn(),
  rpc: vi.fn().mockResolvedValue({ data: true }),
  admin: vi.fn().mockReturnValue(true),
  getUserById: vi.fn().mockResolvedValue({ data: { user: { id: "owner" } } }),
  printer: {
    id: "p",
    model: "P1S",
    status: "idle",
    liveStateConfirmed: true,
    statusSource: "live",
    statusObservedAt: "",
    controlJobKey: "task:4",
  },
}));
vi.mock("@/lib/access/access", () => ({ can: mock.admin }));
vi.mock("@/lib/access/server", () => ({ loadAccessOf: async () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    auth: { admin: { getUserById: mock.getUserById } },
    rpc: mock.rpc,
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { mode: "armed", revision: 4 } }) }) }),
    }),
  }),
}));
vi.mock("@/lib/bambu-cloud", () => ({
  fetchPrinterMetadataCached: async () => [mock.printer],
  fetchPrintersFromCloud: async () => [mock.printer],
}));
vi.mock("@/lib/printer-automation/bridge", () => ({
  getBridgeHealth: async () => ({ printers: [{ id: "p", camera: true, canStart: true }] }),
  controlPrint: mock.control,
}));
vi.mock("@/lib/printer-automation/template-choice", () => ({
  resolveTemplate: async () => "stored",
  storedTemplate: async () => ({ model: "P1S" }),
  storedPreview: async () => new Uint8Array([137,80,78,71]),
  preparedChoices: async () => [],
}));

const token = "t".repeat(36);
async function send(body: object, secret = token) {
  vi.stubEnv("PRINTER_TABLET_TOKEN", token);
  vi.stubEnv("PRINTER_TABLET_USER_ID", "owner");
  return POST(
    new NextRequest("https://example.org/api/printers/tablet", {
      method: "POST",
      headers: { authorization: "Bearer " + secret },
      body: JSON.stringify({ printer: "p", revision: 4, ...body }),
    }),
  );
}
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
it("requires a device token and an authorized account", async () => {
  expect((await send({}, "wrong")).status).toBe(401);
  expect(mock.getUserById).not.toHaveBeenCalled();
  mock.admin.mockReturnValueOnce(false);
  expect((await send({})).status).toBe(403);
  expect(mock.rpc).not.toHaveBeenCalled();
});
it("only arms a checked idle printer through the series worker", async () => {
  const body = {
    action: "start",
    runs: -1,
    template: "local:clips",
    material: { type: "PETG", color: "000000", nozzle: 0.4, source: "auto" },
  };
  vi.stubEnv("PRINTER_AUTOMATION_LIVE_ENABLED", "false");
  expect((await send(body)).status).toBe(403);
  vi.stubEnv("PRINTER_AUTOMATION_LIVE_ENABLED", "true");
  mock.printer.status = "idle";
  mock.printer.statusObservedAt = "";
  expect((await send(body)).status).toBe(409);
  expect(mock.rpc).not.toHaveBeenCalled();
  mock.printer.statusObservedAt = new Date().toISOString();
  expect((await send(body)).status).toBe(200);
  expect(mock.rpc).toHaveBeenCalledWith(
    "tablet_series",
    expect.objectContaining({ p_printer: "p", p_template: "stored", p_revision: 4, p_runs: -1 }),
  );
});
it("checks the live job key and ends the series before stopping", async () => {
  vi.stubEnv("PRINTER_AUTOMATION_LIVE_ENABLED", "true");
  mock.printer.status = "printing";
  mock.printer.statusObservedAt = new Date().toISOString();
  expect((await send({ action: "stop", jobKey: "task:3" })).status).toBe(409);
  expect(mock.rpc).not.toHaveBeenCalled();
  expect(mock.control).not.toHaveBeenCalled();
  expect((await send({ action: "stop", jobKey: "task:4" })).status).toBe(200);
  expect(mock.rpc).toHaveBeenCalledWith("tablet_series", expect.objectContaining({ p_runs: 0 }));
  expect(mock.control).toHaveBeenCalledWith("p", "task:4", "stop");
  expect(mock.rpc.mock.invocationCallOrder[0]).toBeLessThan(mock.control.mock.invocationCallOrder[0]);
});

it("only allows receipts on paired relay deployments and requires a boolean confirmation", async () => {
  vi.stubEnv("PRINTER_INVENTORY_VIA_TABLET", "false");
  expect((await send({ action: "outbox" })).status).toBe(403);
  vi.stubEnv("PRINTER_INVENTORY_VIA_TABLET", "true");
  vi.stubEnv("PRINTER_INVENTORY_TOKEN", "");
  const results = [{ id: "88888888-8888-8888-8888-888888888888", booked: "false" }];
  expect((await send({ action: "receipts", results })).status).toBe(400);
  vi.stubEnv("PRINTER_INVENTORY_TOKEN", "server");
  expect((await send({ action: "outbox" })).status).toBe(403);
});

it("pauses and resumes only the current job without ending the series", async () => {
  vi.stubEnv("PRINTER_AUTOMATION_LIVE_ENABLED", "true");
  mock.printer.status = "printing";
  mock.printer.statusObservedAt = new Date().toISOString();
  const pause = { action: "pause", jobKey: "task:4" };
  const resume = { action: "resume", jobKey: "task:4" };
  expect((await send({ ...pause, revision: 3 })).status).toBe(409);
  expect((await send({ ...pause, jobKey: "task:3" })).status).toBe(409);
  expect((await send(resume)).status).toBe(409);
  expect((await send(pause)).status).toBe(200);
  mock.printer.status = "paused";
  expect((await send(pause)).status).toBe(409);
  expect((await send(resume)).status).toBe(200);
  expect(mock.control.mock.calls).toEqual([["p","task:4","pause"],["p","task:4","resume"]]);
  expect(mock.rpc).not.toHaveBeenCalled();
});

it("returns only compatible template previews to paired tablets", async () => {
  const request = { action: "thumbnail", template: "88888888-8888-8888-8888-888888888888" };
  expect((await send(request, "wrong")).status).toBe(401);
  expect((await send({ ...request, template: "local:../outside" })).status).toBe(400);
  expect((await send({ ...request, template: "local:missing" })).status).toBe(404);
  const image = await send(request);
  expect(image.headers.get("content-type")).toBe("image/png");
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([137,80,78,71]));
  mock.printer.model = "A1";
  expect((await send(request)).status).toBe(409);
  mock.printer.model = "P1S";
});
