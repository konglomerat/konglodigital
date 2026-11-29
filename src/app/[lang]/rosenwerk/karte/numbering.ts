import type { MapItem } from "@/lib/rosenwerk/geometry";
import context from "@/lib/rosenwerk/site.json";

/**
 * Stabile Nummern für Liste und Kartenlabels: erst die Zugänge, dann die
 * Orte, dann das übrige Inventar. Suche und Filter ändern die Nummer eines
 * Eintrags nicht, damit „03“ in der Liste und auf der Karte dasselbe meint.
 */
export function mapNumbers(items: MapItem[]) {
  const ids = [
    ...context.accessPoints.map((p) => p.id),
    ...items.filter((i) => i.type === "place").map((i) => i.id),
    ...items.filter((i) => i.type !== "place").map((i) => i.id),
  ];
  const numbers = new Map<string, string>();
  for (const id of ids)
    if (!numbers.has(id))
      numbers.set(id, String(numbers.size + 1).padStart(2, "0"));
  return numbers;
}
