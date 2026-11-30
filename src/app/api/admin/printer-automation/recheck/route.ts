import { NextResponse, type NextRequest } from "next/server";
import { fetchPrinterMetadataCached, recheckPrinter } from "@/lib/bambu-cloud";
import { adminAutomationRequest, AutomationError } from "@/lib/printer-automation/auth";
import { readLimitedBody } from "@/lib/printer-automation/templates";

export const runtime = "nodejs";

export const POST = (request: NextRequest) => adminAutomationRequest(request, async () => {
  const { printerId, expected } = JSON.parse((await readLimitedBody(request.body, 1024)).toString());
  if (typeof printerId !== "string" || !(await fetchPrinterMetadataCached()).some(p => p.id === printerId))
    throw new AutomationError("Drucker nicht gefunden.", 404);
  if (expected !== undefined && (!expected || typeof expected.taskId !== "string" || !/^[1-9]\d{0,23}$/.test(expected.taskId)
    || !Number.isSafeInteger(expected.code) || expected.code <= 0 || expected.code > 0xffffffff))
    throw new AutomationError("Ungültige Fehlermeldung.");
  try { return NextResponse.json(await recheckPrinter(printerId, expected)); }
  catch { throw new AutomationError("Die Rückmeldung vom Drucker fehlt. Bitte erneut prüfen.", 503); }
});
