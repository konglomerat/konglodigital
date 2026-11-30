import { normalizePrinterModel } from "./decision";

export function usesNativeDetection(model?: string) {
  return ["P2S", "H2D"].includes(normalizePrinterModel(model ?? ""));
}

// Bambu Studio's device_hms and device_error catalogs use two different code formats.
const nativeCodes: Record<string, string> = {
  "0C00030000030008": "Spaghetti am Druckteil", "0C0003000003001B": "Spaghetti am Druckteil",
  "0C00C004": "Spaghetti am Druckteil", "0C008042": "Spaghetti am Druckteil",
  "0C0003000002000E": "Materialansammlung an der Düse", "0C0003000002001C": "Materialansammlung an der Düse",
  "0C00803F": "Materialansammlung an der Düse", "0C008043": "Materialansammlung an der Düse",
  "0C00030000030006": "Filamentstau im Auswurfschacht", "0C00C006": "Filamentstau im Auswurfschacht", "0C008005": "Filamentstau im Auswurfschacht",
  "0C0003000003000D": "Fehlende oder gestörte Extrusion", "0C00030000030010": "Fehlende oder gestörte Extrusion", "0C008040": "Fehlende oder gestörte Extrusion",
  "0C00030000020010": "Fremdkörper auf der Druckplatte", "0C008017": "Fremdkörper auf der Druckplatte",
};

function hexWord(value: unknown) {
  if (typeof value !== "number" && !(typeof value === "string" && /^(?:\d+|0x[\da-f]+)$/i.test(value))) return "";
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 && number <= 0xffffffff ? number.toString(16).toUpperCase().padStart(8, "0") : "";
}

export function readNativeDetection(report?: Record<string, unknown>) {
  const xcam = report?.xcam as { spaghetti_detector?: unknown } | undefined;
  const hms = report?.hms;
  const codes = [hexWord(report?.print_error)];
  if (Array.isArray(hms)) {
    for (const item of hms) {
      const attr = hexWord(item?.attr), code = hexWord(item?.code);
      if (attr && code) codes.push(attr + code);
    }
  }
  return {
    enabled: typeof xcam?.spaghetti_detector === "boolean" ? xcam.spaghetti_detector : null,
    reported: Array.isArray(hms),
    findings: [...new Set(codes.map(code => nativeCodes[code]).filter(Boolean))].sort(),
  };
}
