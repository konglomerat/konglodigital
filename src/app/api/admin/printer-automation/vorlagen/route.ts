import fs from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { AutomationError, adminAutomationRequest } from "@/lib/printer-automation/auth";
import { preparedDirectory, readPreparedTemplates } from "@/lib/printer-automation/prepared-templates";

export const runtime = "nodejs";
export const GET = (request: NextRequest) => adminAutomationRequest(request, async () => {
  const id = request.nextUrl.searchParams.get("id") ?? "";
  const format = request.nextUrl.searchParams.get("format");
  if (!/^[A-Za-z0-9-]+$/.test(id) || !["image", "file"].includes(format ?? "")) throw new AutomationError("Ungültige Vorlage.");
  const template = (await readPreparedTemplates()).find(row => row.id === id);
  if (!template) throw new AutomationError("Vorlage nicht gefunden.", 404);
  const image = format === "image";
  const name = image ? "vorschau.png" : path.basename(template.file);
  const bytes = await fs.readFile(path.join(preparedDirectory(), id, name));
  return new NextResponse(new Uint8Array(bytes), { headers: {
    "Content-Type": image ? "image/png" : "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    ...(!image && { "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}` }),
  } });
});
