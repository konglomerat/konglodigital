import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getNativeSenderLogin } from "@/lib/bambu-cloud";
import { validWorkerSecret } from "@/lib/printer-automation/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The server-side sender has its own credential. The display only knows its TLS pairing key.
export async function POST(req: NextRequest) {
  const file = path.resolve(process.env.PRINTER_AUTOMATION_DATA_DIR || ".data/printer-automation", "sender.token");
  const secret = await fs.readFile(file, "utf8").catch(() => "");
  const headers = { "Cache-Control": "private, no-store" };
  if (!validWorkerSecret(req.headers.get("authorization"), secret.trim())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  // The group is inherited from the pre-provisioned shared directory. Only
  // the local SDK service can read the session. Credentials never enter HTTP.
  const dir = path.join(path.dirname(file), "native-session");
  const tmp = path.join(dir, randomUUID() + ".tmp");
  try {
    await fs.writeFile(tmp, JSON.stringify(await getNativeSenderLogin()), { flag: "wx", mode: 0o640 });
    await fs.chmod(tmp, 0o640);
    await fs.rename(tmp, path.join(dir, "session.json"));
    return NextResponse.json({ ready: true }, { headers });
  } catch {
    return NextResponse.json({ error: "Bambu-Anmeldung fehlt" }, { status: 503, headers });
  } finally {
    await fs.unlink(tmp).catch(() => {});
  }
}
