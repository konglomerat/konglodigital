import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fetchPrinterMetadataCached, fetchPrintersFromCloud, fetchPrinterHistory } from "@/lib/bambu-cloud";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { validWorkerSecret, AutomationError } from "@/lib/printer-automation/auth";
import { isFreshIdle, normalizePrinterModel } from "@/lib/printer-automation/decision";
import { notifyPrinterEmptied } from "@/lib/printer-automation/print-monitor";
import { preparedDirectory, readPreparedTemplates } from "@/lib/printer-automation/prepared-templates";
import { storedBytes, storedTemplate, storedPreview } from "@/lib/printer-automation/template-choice";
import { inspectPrintFile, readLimitedBody } from "@/lib/printer-automation/templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const dataDir = () => path.resolve(process.env.PRINTER_AUTOMATION_DATA_DIR || ".data/printer-automation");
const headers = { "Cache-Control": "private, no-store" };
async function handle(request: NextRequest, action: () => Promise<Response>) {
  try {
    const secret = process.env.PRINTER_TERMINAL_TOKEN || await fs.readFile(path.join(dataDir(), "terminal.token"), "utf8").catch(() => "");
    if (!validWorkerSecret(request.headers.get("authorization"), secret.trim())) throw new AutomationError("Gerät nicht gekoppelt.", 401);
    return await action();
  } catch (error) {
    return NextResponse.json({ error: error instanceof AutomationError ? error.message : "Dienst nicht verfügbar." },
      { status: error instanceof AutomationError ? error.status : 503, headers });
  }
}

async function catalog() {
  const local = (await readPreparedTemplates()).filter(t => t.ready && t.plate);
  const database = await createSupabaseAdminClient().from("printer_automation_templates")
    .select("id,name,file_name,model,plate").order("created_at", { ascending: false });
  if (database.error && !local.length) throw new AutomationError("Vorlagen nicht verfügbar.", 503);
  return [
    ...local.map(t => ({ id: "local:" + t.id, name: t.group + " · " + t.part, model: t.model, plate: t.plate!, aliases: [t.file, t.source] })),
    ...(database.data ?? []).map(t => ({ id: t.id, name: t.name, model: t.model, plate: t.plate, aliases: [t.file_name] })),
  ];
}

export const GET = (req: NextRequest) => handle(req, async () => {
  const id = req.nextUrl.searchParams.get("printer");
  const printers = await fetchPrinterMetadataCached();
  if (!id && req.nextUrl.searchParams.get("format") === "index") {
    const templates = await catalog();
    return NextResponse.json({ printers: printers.map(({ id, name, model }) => ({
      id, name, model, templates: templates.filter(t => normalizePrinterModel(t.model) === normalizePrinterModel(model))
        .map(({ id, name, plate }) => ({ id, name, plate })),
    })) }, { headers });
  }
  if (!id) return NextResponse.json({ printers: printers.map(({id,name,model}) => ({id,name,model})) }, { headers });
  const printer = printers.find(p => p.id === id);
  if (!printer) throw new AutomationError("Drucker unbekannt.", 404);
  const format = req.nextUrl.searchParams.get("format");
  if (format === "status") {
    const p = (await fetchPrintersFromCloud()).find(p => p.id === id);
    return NextResponse.json({ idle: isFreshIdle(p, Date.now()), status: p?.status, inventory: p?.materialInventory }, { headers });
  }
  const templates = (await catalog()).filter(t => normalizePrinterModel(t.model) === normalizePrinterModel(printer.model));
  if (format === "file" || format === "image") {
    const selected = templates.find(t => t.id === req.nextUrl.searchParams.get("template"));
    if (!selected) throw new AutomationError("Vorlage passt nicht zum Drucker.", 404);
    if (format === "image") {
      let image: Uint8Array;
      if (selected.id.startsWith("local:")) {
        const key = selected.id.slice(6);
        if (!/^[a-zA-Z0-9_-]+$/.test(key)) throw new AutomationError("Vorlagen-ID ungültig.");
        image = await fs.readFile(path.join(preparedDirectory(), key, "vorschau.png"));
      } else {
        image = await storedPreview(await storedTemplate(selected.id));
      }
      return new Response(new Uint8Array(image), { headers: { ...headers, "Content-Type": "image/png",
        "X-Content-SHA256": createHash("sha256").update(image).digest("hex") } });
    }
    let bytes: Buffer, filename: string, hash: string | undefined;
    if (selected.id.startsWith("local:")) {
      const key = selected.id.slice(6);
      if (!/^[a-zA-Z0-9_-]+$/.test(key)) throw new AutomationError("Vorlagen-ID ungültig.");
      filename = path.basename(selected.aliases[0]);
      bytes = await fs.readFile(path.join(preparedDirectory(), key, filename));
    } else {
      const stored = await storedTemplate(selected.id);
      bytes = await storedBytes(stored); filename = stored.file_name; hash = stored.sha256;
    }
    const metadata = inspectPrintFile(bytes, filename, printer.model, selected.plate);
    if (hash && metadata.sha256 !== hash) throw new AutomationError("Vorlage verändert.", 409);
    return new Response(new Uint8Array(bytes), { headers: { ...headers, "Content-Type": "application/octet-stream", "X-Content-SHA256": metadata.sha256 } });
  }
  const recent = (await fetchPrinterHistory(id).catch(() => null))?.jobs ?? [];
  const clean = (name: string) => name.trim().toLowerCase().replace(/(?:\.gcode)?\.3mf$/, "");
  const jobs = recent.map(job => {
    const matches = templates.filter(t => t.plate === job.plate && [t.name, ...t.aliases].some(n => clean(n) === clean(job.title)));
    return { name: job.title, template: matches.length === 1 ? matches[0].id : null };
  });
  return NextResponse.json({ templates: templates.map(({id,name,plate}) => ({id,name,plate})), recent: jobs }, { headers });
});

export const POST = (req: NextRequest) => handle(req, async () => {
  const body = JSON.parse((await readLimitedBody(req.body, 1024)).toString());
  if (body.action !== "emptied" || typeof body.printer !== "string") throw new AutomationError("Ungültige Meldung.");
  const printers = await fetchPrinterMetadataCached();
  const target = printers.find(p => p.id === body.printer);
  if (!target && body.printer !== "all") throw new AutomationError("Drucker unbekannt.", 404);
  await notifyPrinterEmptied(target?.name ?? null);
  return NextResponse.json({ sent: true }, { headers });
});
