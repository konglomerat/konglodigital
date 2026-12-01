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
  const bboxFile = `Metadata/plate_${plate}.json`;
  const files = unzipSync(bytes, {
    filter: (e) => (e.name === file || e.name === bboxFile) && e.originalSize <= 1024 * 1024,
  });
  const xml = files[file];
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
  const plates: Plate[] = xml ? parser.parse(strFromU8(xml)).config?.plate ?? [] : [];
  const matches = plates.filter(
    (p) => p.metadata?.some((m) => m.key === "index" && m.value === String(plate)),
  );
  if (matches.length > 1) return [];
  const objects = matches[0]?.object;
  if (objects?.length) return countPlateObjects(objects, title);
  if (!files[bboxFile]) return [];
  const boxes = JSON.parse(strFromU8(files[bboxFile])).bbox_objects;
  return Array.isArray(boxes) ? countPlateObjects(boxes, title) : [];
}

export function countPlateObjects(
  objects: { name?: string; skipped?: string; identify_id?: string }[],
  title: string,
  excluded: Set<string> = new Set(),
): PartQuantity[] {
  const counts = new Map<string, number>();
  for (const object of objects) {
    if (excluded.has(String(object.identify_id))) continue;
    if (object.skipped === "true" || object.skipped === "1") continue;
    const name = typeof object?.name === "string" ? object.name.trim() : "";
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
