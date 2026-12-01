import { fetchHistoryPlateLayout } from "@/lib/bambu-cloud";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { checkedParts, countPlateObjects, plateParts, type PartQuantity } from "./production-parts";
import { storedBytes, storedTemplate } from "./template-choice";
import { readLimitedBody } from "./templates";
import { MAX_TEMPLATE_BYTES } from "./types";

export const layoutFields = "id,title,template_id,task_id,printer_id,plate_items,plate_checked_at";
type Source = {
  id: string;
  title: string;
  template_id: string | null;
  task_id: string | null;
  printer_id: string;
  plate_items: PartQuantity[] | null;
  plate_checked_at: string | null;
};
const retryAfter = 60 * 60_000;
const running = new Map<string, Promise<PartQuantity[]>>();

async function detect(row: Source) {
  if (row.task_id) {
    const layout = await fetchHistoryPlateLayout(row.printer_id, row.task_id).catch(() => null);
    if (layout) {
      const excluded = new Set<string>();
      for (const list of [layout.skipped, layout.taskSkipped]) {
        if (list == null) continue;
        if (!Array.isArray(list)) return [];
        for (const object of list) {
          const id = typeof object === "object" ? object?.identify_id : object;
          if (!/^\d+$/.test(String(id))) return [];
          excluded.add(String(id));
        }
      }
      if (layout.objects?.length) {
        if (excluded.size && layout.objects.some((o) => o.identify_id == null)) return [];
        return countPlateObjects(layout.objects, row.title, excluded);
      }
      if (excluded.size) return [];
      if (!row.template_id && layout.archive)
        return plateParts(
          await readLimitedBody(await layout.archive(), MAX_TEMPLATE_BYTES),
          layout.plate,
          row.title,
        );
    }
  }
  if (row.template_id) {
    const template = await storedTemplate(row.template_id);
    return plateParts(await storedBytes(template), template.plate, template.name);
  }
  return [];
}

export async function productionLayout(row: Source): Promise<PartQuantity[]> {
  if (row.plate_items) return row.plate_items;
  if (row.plate_checked_at && Date.now() - Date.parse(row.plate_checked_at) < retryAfter) return [];
  const active = running.get(row.id);
  if (active) return active;
  const pending = (async () => {
    const parts = checkedParts(await detect(row).catch(() => [])) ?? [];
    const { error } = await createSupabaseAdminClient()
      .from("printer_production")
      .update({ plate_items: parts.length ? parts : null, plate_checked_at: new Date().toISOString() })
      .eq("id", row.id)
      .is("plate_items", null);
    if (error) throw error;
    return parts;
  })().finally(() => running.delete(row.id));
  running.set(row.id, pending);
  return pending;
}

export async function prepareProductionLayouts() {
  const before = new Date(Date.now() - retryAfter).toISOString();
  const { data, error } = await createSupabaseAdminClient()
    .from("printer_production")
    .select(layoutFields)
    .eq("outcome", "pending")
    .is("plate_items", null)
    .or(`plate_checked_at.is.null,plate_checked_at.lt.${before}`)
    .order("plate_checked_at", { nullsFirst: true })
    .order("finished_at", { ascending: false })
    .limit(4);
  if (error) throw error;
  await Promise.all((data ?? []).map(productionLayout));
}
