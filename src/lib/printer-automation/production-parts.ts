import { XMLParser } from "fast-xml-parser";
import { strFromU8, unzipSync } from "fflate";

export type PartQuantity = { name: string; quantity: number };

export function partTitle(name: string) {
  return name
    .trim()
    .replace(/\s*·\s*PETG Matte$/i, "")
    .trim();
}

export function plateParts(bytes: Uint8Array, plate: number, title: string): PartQuantity[] {
  const file = "Metadata/slice_info.config";
  const xml = unzipSync(bytes, { filter: (e) => e.name === file && e.originalSize <= 1024 * 1024 })[file];
  if (!xml) return [];
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    processEntities: false,
    isArray: (name) => ["plate", "metadata", "object"].includes(name),
  });
  type Plate = {
    metadata?: { key: string; value: string }[];
    object?: { name?: string; skipped?: string; identify_id?: string }[];
  };
  const plates: Plate[] = parser.parse(strFromU8(xml)).config?.plate ?? [];
  const matches = plates.filter(
    (p) => p.metadata?.some((m) => m.key === "index" && m.value === String(plate)),
  );
  if (matches.length !== 1) return [];
  const counts = new Map<string, number>();
  for (const object of matches[0].object ?? []) {
    if (object.skipped === "true" || object.skipped === "1") continue;
    const name = object.name?.trim();
    if (!name || (object.skipped && !["false", "0"].includes(object.skipped))) return [];
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return Array.from(counts, ([name, quantity]) => ({
    name: counts.size === 1 ? partTitle(title) || name : partTitle(title) + " · " + name,
    quantity,
  }));
}

export function checkedParts(input: unknown): PartQuantity[] | null {
  if (!Array.isArray(input) || !input.length || input.length > 100) return null;
  const seen = new Set<string>();
  const items = [];
  for (const item of input) {
    const name = typeof item?.name === "string" ? item.name.trim().replace(/\s+/g, " ") : "";
    if (
      !name ||
      name.length > 160 ||
      seen.has(name.toLowerCase()) ||
      !Number.isSafeInteger(item.quantity) ||
      item.quantity < 1 ||
      item.quantity > 100_000
    )
      return null;
    seen.add(name.toLowerCase());
    items.push({ name, quantity: item.quantity });
  }
  return items;
}
