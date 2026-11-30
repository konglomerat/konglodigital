import { NextResponse, type NextRequest } from "next/server";
import { validWorkerSecret } from "@/lib/printer-automation/auth";
import { monitorTick } from "@/lib/printer-automation/print-monitor";

export const runtime = "nodejs";
export const maxDuration = 600;

export async function POST(request: NextRequest) {
  if (!validWorkerSecret(request.headers.get("authorization"), process.env.PRINTER_AUTOMATION_WORKER_SECRET))
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try { return NextResponse.json(await monitorTick(), { headers: { "Cache-Control": "no-store" } }); }
  catch { return NextResponse.json({ error: "Kameraprüfung oder Telegram-Zustellung fehlgeschlagen." }, { status: 503 }); }
}
