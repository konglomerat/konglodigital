import fs from "node:fs/promises";
import path from "node:path";

export const preparedDirectory = () => path.resolve(process.env.PRINTER_AUTOMATION_DATA_DIR || ".data/printer-automation", "Druckvorlagen");

type PreparedTemplate = {
  id: string; group: string; part: string; model: string; date: string;
  file: string; ready: boolean; source: string; sourcePlate: number; plate?: number; plateName?: string; reason?: string; warning?: string;
  materials: string[]; nozzles: string[]; automationProfileSupported: boolean;
};

export async function readPreparedTemplates(): Promise<PreparedTemplate[]> {
  try {
    return JSON.parse(await fs.readFile(path.join(preparedDirectory(), "manifest.json"), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
