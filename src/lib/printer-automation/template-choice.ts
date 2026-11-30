import { unzipSync } from "fflate";
import fs from "node:fs/promises";
import path from "node:path";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AutomationError } from "./auth";
import { normalizePrinterModel } from "./decision";
import { preparedDirectory, readPreparedTemplates } from "./prepared-templates";
import { savePrintTemplate } from "./save-template";
import { inspectPrintFile } from "./templates";
import { AUTOMATION_BUCKET, MAX_TEMPLATE_BYTES, type PrintTemplate, type TemplateChoice } from "./types";

export async function preparedChoices(): Promise<TemplateChoice[]> {
  return (await readPreparedTemplates()).flatMap(t => t.ready && t.plate ? [{
    id: `local:${t.id}`, name: `${t.group} · ${t.part}`, model: t.model, plate: t.plate,
    image: `/api/admin/printer-automation/vorlagen?id=${encodeURIComponent(t.id)}&format=image`,
    loopSupported: t.automationProfileSupported,
  }] : []);
}

export async function storedTemplate(id: string): Promise<PrintTemplate> {
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw new AutomationError("Ungültige Vorlage.");
  const { data, error } = await createSupabaseAdminClient().from("printer_automation_templates").select("*").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) throw new AutomationError("Vorlage nicht gefunden.", 404);
  return data;
}

export async function storedBytes(template: PrintTemplate) {
  const { data, error } = await createSupabaseAdminClient().storage.from(AUTOMATION_BUCKET).download(template.storage_path);
  if (error || !data || data.size > MAX_TEMPLATE_BYTES) throw new AutomationError("Druckdatei nicht verfügbar.", 409);
  return Buffer.from(await data.arrayBuffer());
}

export async function storedPreview(template: PrintTemplate) {
  const bytes = await storedBytes(template);
  const paths = [`Metadata/plate_${template.plate}.png`, `Metadata/plate_${template.plate}_small.png`,
    `Metadata/plate_no_light_${template.plate}.png`, `Metadata/top_${template.plate}.png`];
  const entries = unzipSync(bytes, { filter: entry => paths.includes(entry.name) && entry.originalSize <= 4 * 1024 * 1024 });
  const png = paths.map(name => entries[name]).find(image => image?.length);
  if (!png) throw new AutomationError("Die Druckdatei enthält kein Vorschaubild für diese Platte.", 404);
  return png;
}

// Called only when saving a loop. Its database record and worker are bound to a physical printer.
export async function resolveTemplate(id: string, printer: { id: string; model: string }, userId: string) {
  let name: string, fileName: string, plate: number, bytes: Buffer;
  let expectedHash: string | undefined;
  if (id.startsWith("local:")) {
    const row = (await readPreparedTemplates()).find(t => t.id === id.slice(6));
    if (!row?.ready || !row.plate || !row.automationProfileSupported || normalizePrinterModel(row.model) !== normalizePrinterModel(printer.model))
      throw new AutomationError("Diese Vorlage passt nicht zur Dauerschleife dieses Druckers.", 409);
    name = `${row.group} · ${row.part}`;
    fileName = path.basename(row.file);
    plate = row.plate;
    bytes = await fs.readFile(path.join(preparedDirectory(), row.id, fileName));
  } else {
    const source = await storedTemplate(id);
    if (normalizePrinterModel(source.model) !== normalizePrinterModel(printer.model)) throw new AutomationError("Die Vorlage passt nicht zum Druckermodell.", 409);
    if (source.printer_id === printer.id) return source.id;
    name = source.name; fileName = source.file_name; plate = source.plate;
    bytes = await storedBytes(source);
    expectedHash = source.sha256;
  }
  const metadata = inspectPrintFile(bytes, fileName, printer.model, plate);
  if (expectedHash && metadata.sha256 !== expectedHash) throw new AutomationError("Die gespeicherte Druckdatei hat sich geändert.", 409);
  const { data, error } = await createSupabaseAdminClient().from("printer_automation_templates")
    .select("id").eq("printer_id", printer.id).eq("sha256", metadata.sha256).eq("plate", plate).eq("name", name).limit(1).maybeSingle();
  if (error) throw error;
  return data?.id ?? await savePrintTemplate(bytes, { printer_id: printer.id, name, file_name: fileName, ...metadata,
    use_ams: false, ams_mapping: [], created_by: userId });
}
