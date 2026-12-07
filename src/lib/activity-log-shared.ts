// Teile des Aktivitätslogs ohne Server-Abhängigkeit: Bereiche, Status und das
// Kürzen der Details (testbar, auch in der Seite nutzbar).

export const ACTIVITY_AREAS = {
  buchung: "Einnahmen & Ausgaben",
  barkasse: "Barkasse",
  erstattung: "Rückerstattung",
  beleg: "Belege bearbeiten",
  ehrenamtsbonus: "Ehrenamtsbonus",
  tarif: "Tarifwechsel",
  profil: "Profil",
  antrag: "Mitgliedsanträge",
} as const;

export type ActivityArea = keyof typeof ACTIVITY_AREAS;

export type ActivityStatus = "ok" | "warning" | "error";

export const activityStatus = (
  ok: boolean,
  warnings: readonly unknown[] = [],
): ActivityStatus => (!ok ? "error" : warnings.length > 0 ? "warning" : "ok");

export const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : (() => {
          try {
            return JSON.stringify(error);
          } catch {
            return String(error);
          }
        })();

const MAX_STRING = 2000;
const MAX_ITEMS = 30;
const MAX_DEPTH = 5;

/** Hält Details klein: lange Strings (Base64, HTML) und große Listen gekürzt. */
export const compactDetail = (value: unknown, depth = 0): unknown => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    return value.length > MAX_STRING
      ? `${value.slice(0, MAX_STRING)}… (${value.length} Zeichen)`
      : value;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Error) return { error: value.message };
  if (depth >= MAX_DEPTH) return "…";
  if (Array.isArray(value)) {
    const items = value
      .slice(0, MAX_ITEMS)
      .map((item) => compactDetail(item, depth + 1));
    if (value.length > MAX_ITEMS) items.push(`… (${value.length} Einträge)`);
    return items;
  }
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined && typeof entry !== "function")
        .slice(0, MAX_ITEMS)
        .map(([key, entry]) => [key, compactDetail(entry, depth + 1)]),
    );
  }
  return String(value);
};
