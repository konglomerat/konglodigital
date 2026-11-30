import { XMLParser } from "fast-xml-parser";
import { createHash } from "node:crypto";
import { strFromU8, unzipSync } from "fflate";
import { AutomationError } from "./auth";
import { normalizePrinterModel } from "./decision";
import { MAX_TEMPLATE_BYTES } from "./types";
import type { MaterialRequirement, MaterialSlot } from "./material";

export function inspectPrintFile(bytes: Uint8Array, fileName: string, expectedModel: string, plate: number) {
  if (!fileName.toLowerCase().endsWith(".gcode.3mf") || !bytes.length || bytes.length > MAX_TEMPLATE_BYTES) {
    throw new AutomationError("Bitte eine geslicte .gcode.3mf-Datei mit höchstens 50 MB auswählen.");
  }
  if (!Number.isInteger(plate) || plate < 1 || plate > 100) throw new AutomationError("Ungültige Druckplatte.");
  const entries = new Set<string>();
  let expandedSize = 0;
  let plateFound = false;
  let settings: ReturnType<typeof unzipSync>;
  try {
    settings = unzipSync(bytes, { filter(entry) {
      if (entries.has(entry.name) || entries.size > 1000 || entry.name.includes("..") || entry.name.startsWith("/")) throw new Error("Invalid ZIP entries");
      entries.add(entry.name);
      expandedSize += entry.originalSize;
      if (expandedSize > 1024 * 1024 * 1024) throw new Error("Archive too large");
      if (entry.name === `Metadata/plate_${plate}.gcode` && entry.originalSize > 0) plateFound = true;
      const metadata = entry.name === "Metadata/project_settings.config";
      if (metadata && entry.originalSize > 1024 * 1024) throw new Error("Metadata too large");
      return metadata;
    } });
  } catch {
    throw new AutomationError("Die Druckdatei ist beschädigt oder ihr Archiv ist zu groß.");
  }
  if (!plateFound) throw new AutomationError(`Die Datei enthält keinen geslicten G-Code für Platte ${plate}.`);
  let model: string;
  try {
    const config = JSON.parse(strFromU8(settings["Metadata/project_settings.config"]));
    if (typeof config.printer_model !== "string" || !config.printer_model.trim()) throw new Error("Missing model");
    model = config.printer_model.trim();
  } catch {
    throw new AutomationError("Das Druckermodell fehlt in der Datei. Bitte in Bambu Studio neu slicen und als Druckdatei exportieren.");
  }
  if (normalizePrinterModel(model) !== normalizePrinterModel(expectedModel)) {
    throw new AutomationError(`Die Datei wurde für ${model} geslicet, nicht für ${expectedModel}.`);
  }
  return { model, plate, sha256: createHash("sha256").update(bytes).digest("hex") };
}

type SliceFilament = { id: string; used_g?: string; used_m?: string; tray_info_idx: string; type: string; color: string };
type SlicePlate = { metadata: { key: string; value: string }[]; filament?: SliceFilament[];
  nozzle?: { extruder_id: string; nozzle_diameter: string; volume_type: string }[] };

export function plateMaterial(bytes: Uint8Array, model: string, plate: number) {
  const entries = unzipSync(bytes, { filter: entry => ["Metadata/project_settings.config", "Metadata/slice_info.config"].includes(entry.name)
    && entry.originalSize <= 1024 * 1024 });
  const cfg = JSON.parse(strFromU8(entries["Metadata/project_settings.config"]));
  const profiles = cfg.filament_ids, types = cfg.filament_type;
  const dual = normalizePrinterModel(model) === "H2D";
  if (!Array.isArray(profiles) || !profiles.length || profiles.length > 16 || !Array.isArray(types) || types.length !== profiles.length
    || !Array.isArray(cfg.nozzle_diameter) || cfg.nozzle_diameter.length !== (dual ? 2 : 1)) return null;
  const diameters: number[] = cfg.nozzle_diameter.map(Number);
  if (!diameters.every(d => [0.2, 0.4, 0.6, 0.8].includes(d))) return null;
  let index = 0, extruder = 0, color = "";
  const xml = entries["Metadata/slice_info.config"];
  if (xml) {
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "", processEntities: false,
      isArray: name => ["plate", "metadata", "filament", "nozzle"].includes(name) });
    const parsed: SlicePlate[] = parser.parse(strFromU8(xml)).config?.plate ?? [];
    const selected = parsed.filter(p => p.metadata?.some(m => m.key === "index" && m.value === String(plate)));
    if (selected.length !== 1) return null;
    const used = selected[0].filament?.filter(f => Number(f.used_g) > 0 || Number(f.used_m) > 0);
    if (used?.length !== 1) return null;
    const filament = used[0];
    index = Number(filament.id) - 1;
    if (!Number.isInteger(index) || index < 0 || index >= profiles.length || profiles[index] !== filament.tray_info_idx
      || types[index] !== filament.type || !/^#[0-9a-f]{6}$/i.test(filament.color)) return null;
    color = filament.color.slice(1).toUpperCase();
    if (dual) {
      const metadata = Object.fromEntries(selected[0].metadata.map(m => [m.key, m.value]));
      const tool = metadata.filament_maps?.trim().split(/\s+/)[index];
      if (!["1", "2"].includes(tool) || metadata.enable_filament_dynamic_map !== "false"
        || metadata.nozzle_volume_type?.trim().split(/\s+/)[Number(tool) - 1] !== "0") return null;
      if (selected[0].nozzle?.some(n => n.extruder_id !== tool || Number(n.nozzle_diameter) !== diameters[Number(tool) - 1]
        || n.volume_type !== "Standard")) return null;
      extruder = tool === "1" ? 1 : 0;
    }
  } else if (dual || profiles.length !== 1) return null;
  if (!profiles[index] || !types[index]) return null;
  return { extruder, color, profile: String(profiles[index]), type: String(types[index]), nozzle: diameters[dual ? 1 - extruder : 0] };
}

export function validatePrintMaterial(bytes: Uint8Array, fileName: string, model: string, plate: number,
  requirement: MaterialRequirement, slot: MaterialSlot, layout = plateMaterial(bytes, model, plate)) {
  inspectPrintFile(bytes, fileName, model, plate);
  if (!layout || layout.extruder !== slot.extruder) return "Die Werkzeugzuordnung der geslicten Platte passt nicht zur Zuführung.";
  if (layout.type !== requirement.type || layout.nozzle !== requirement.nozzle || layout.profile !== slot.profile)
    return "Material, Filamentprofil oder Düse passen nicht zur geslicten Platte.";
  return null;
}

export async function readLimitedBody(body: ReadableStream<Uint8Array> | null, limit: number) {
  if (!body) throw new AutomationError("Datei fehlt.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new AutomationError("Datei ist zu groß.", 413);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  return Buffer.concat(chunks);
}
