import { NextResponse, type NextRequest } from "next/server";
import { adminAutomationRequest, AutomationError } from "@/lib/printer-automation/auth";
import { controlPrint } from "@/lib/printer-automation/bridge";
import { readLimitedBody } from "@/lib/printer-automation/templates";

export const runtime = "nodejs";

export const POST = (request: NextRequest) => adminAutomationRequest(request, async () => {
  if (process.env.PRINTER_AUTOMATION_LIVE_ENABLED !== "true") throw new AutomationError("Echtbetrieb ist gesperrt.", 403);
  const { printerId, jobKey, action } = JSON.parse((await readLimitedBody(request.body, 2048)).toString());
  if (typeof printerId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(printerId)
    || typeof jobKey !== "string" || jobKey.length > 512 || !/^(?:task:[1-9]\d{0,23}|local:[1-9]\d*:[^\r\n]+)$/.test(jobKey)
    || !["pause", "resume", "stop"].includes(action)) throw new AutomationError("Ungültige Drucksteuerung.");
  await controlPrint(printerId, jobKey, action);
  return NextResponse.json({ message: { pause: "Pause", resume: "Fortsetzen", stop: "Abbruch" }[action as "pause" | "resume" | "stop"] + " vom Drucker bestätigt." });
});
