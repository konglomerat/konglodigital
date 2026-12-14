import { syncPrintInventory } from "@/lib/printer-automation/inventory";
import { NextResponse, type NextRequest } from "next/server";
import { validWorkerSecret } from "@/lib/printer-automation/auth";
import { monitorTick } from "@/lib/printer-automation/print-monitor";

import { prepareProductionLayouts } from "@/lib/printer-automation/production-layout";

export const runtime = "nodejs";
export const maxDuration = 600;

export async function POST(request: NextRequest) {
  if (!validWorkerSecret(request.headers.get("authorization"), process.env.PRINTER_AUTOMATION_WORKER_SECRET))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    await syncPrintInventory().catch(() => console.warn("Inventory-Abgleich ausstehend."));
    const result = await monitorTick();
    await prepareProductionLayouts().catch(()=>console.warn("Stückzahlen werden erneut geprüft."));
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } }); }
  catch { return NextResponse.json({ error: "Kameraprüfung oder Telegram-Zustellung fehlgeschlagen." }, { status: 503 }); }
}
