import fs from "node:fs/promises";
import path from "node:path";
import { inspectPrintFile, plateMaterial } from "./templates";
import { MAX_TEMPLATE_BYTES } from "./types";

export const preparedDirectory = () => path.resolve(process.env.PRINTER_AUTOMATION_DATA_DIR || ".data/printer-automation", "Druckvorlagen");

type PreparedTemplate = {
  id: string; group: string; part: string; model: string; date: string;
  file: string; ready: boolean; source: string; sourcePlate: number; plate?: number; plateName?: string; reason?: string; warning?: string;
  materials: string[]; nozzles: string[]; automationProfileSupported: boolean;
};

const compatibility = new Map<string, { version: string; supported: boolean }>();

async function supportsSeries(row: PreparedTemplate) {
  if (!row.ready || !row.plate) return false;
  const name = path.basename(row.file);
  const file = path.join(preparedDirectory(), row.id, name);
  try {
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > MAX_TEMPLATE_BYTES) return false;
    const version = [row.model, row.plate, stat.size, stat.ctimeMs, stat.mtimeMs].join(":");
    const cached = compatibility.get(file);
    if (cached?.version === version) return cached.supported;
    const bytes = await fs.readFile(file);
    inspectPrintFile(bytes, name, row.model, row.plate);
    const supported = Boolean(plateMaterial(bytes, row.model, row.plate));
    compatibility.set(file, { version, supported });
    return supported;
  } catch { return false; }
}

export async function readPreparedTemplates(): Promise<PreparedTemplate[]> {
  try {
    const rows: PreparedTemplate[] = JSON.parse(await fs.readFile(path.join(preparedDirectory(), "manifest.json"), "utf8"));
    for (const row of rows) row.automationProfileSupported = await supportsSeries(row);
    return rows;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
