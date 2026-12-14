import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AutomationError } from "./auth";

type Entry = { id: string; resource_id: string; production_id: string; delta: number };
async function inventory(resource: string, entry?: Entry) {
  const token = process.env.PRINTER_INVENTORY_TOKEN;
  const org = process.env.PRINTER_INVENTORY_ORGANIZATION_ID;
  if (!token) throw new AutomationError("Inventory-Zugang in KongloDigital fehlt.", 503);
  const headers: Record<string, string> = {
    Authorization: "Bearer " + token,
    "Content-Type": "application/json",
  };
  if (org) headers["X-Organization-ID"] = org;
  if (entry) headers["Idempotency-Key"] = entry.id;
  const base = "https://inventory.paperlesspaper.de/api/v1/resources/" + resource + "/stock";
  const response = await fetch(base + (entry ? "/movements" : ""), {
    method: entry ? "POST" : "GET",
    headers,
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    body: entry
      ? JSON.stringify({
          delta: entry.delta,
          type: entry.delta > 0 ? "receipt" : "issue",
          reason: "3D-Druck · KongloDigital · " + entry.production_id,
        })
      : undefined,
  });
  if (!response.ok) throw new AutomationError("Inventory-Zugang und Artikel prüfen.", 503);
  return response.json();
}

export async function checkDestination(resource: string) {
  const data = await inventory(resource);
  if (data.resource?.id !== resource || data.config?.trackingMode !== "bulk" || data.canManageStock !== true)
    throw new AutomationError("Dieser Artikel erlaubt keine Mengenbuchung.", 409);
}

export async function deliverEntry(entry: Entry) {
  const { movement } = await inventory(entry.resource_id, entry);
  if (
    movement?.resourceId !== entry.resource_id ||
    movement.delta !== entry.delta ||
    !Number.isInteger(movement.balanceAfter)
  )
    throw new Error("Unbestätigte Lagerbewegung");
}

export async function dueEntries(): Promise<Entry[]> {
  const db = createSupabaseAdminClient();
  const { data, error } = await db
    .from("printer_inventory_due_entries")
    .select("id,resource_id,production_id,delta")
    .order("attempted_at", { nullsFirst: true })
    .order("seq")
    .limit(12);
  if (error) throw error;
  return data;
}

export async function recordReceipt(id: string, booked: boolean) {
  const now = new Date().toISOString();
  const result = await createSupabaseAdminClient()
    .from("printer_inventory_queue")
    .update(booked ? { booked_at: now } : { attempted_at: now })
    .eq("id", id)
    .is("booked_at", null);
  if (result.error) throw result.error;
}

// The row ID and payload survive crashes and concurrent retries. In particular
// never generate a new key after a timeout, even if stock has since changed.
export async function syncPrintInventory() {
  if (!process.env.PRINTER_INVENTORY_TOKEN) return;
  const data = await dueEntries();
  await Promise.all(
    data.map(async (row) => {
      try {
        await deliverEntry(row);
        await recordReceipt(row.id, true);
      } catch {
        console.warn("Inventory-Buchung offen", row.id);
        await recordReceipt(row.id, false);
      }
    }),
  );
}
