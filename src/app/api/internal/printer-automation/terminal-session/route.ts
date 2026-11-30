import fs from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { getCameraCloudCredentials } from "@/lib/bambu-cloud";
import { validWorkerSecret } from "@/lib/printer-automation/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The server-side sender has its own credential. The display only knows its TLS pairing key.
export async function GET(req: NextRequest) {
  const file = path.resolve(process.env.PRINTER_AUTOMATION_DATA_DIR || ".data/printer-automation", "sender.token");
  const secret = await fs.readFile(file, "utf8").catch(() => "");
  const headers = { "Cache-Control": "private, no-store" };
  if (!validWorkerSecret(req.headers.get("authorization"), secret.trim())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  try {
    return NextResponse.json(await getCameraCloudCredentials(), { headers });
  } catch {
    return NextResponse.json({ error: "Bambu-Anmeldung fehlt" }, { status: 503, headers });
  }
}
