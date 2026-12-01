import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AutomationError } from "./auth";
import { checkedParts } from "./production-parts";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

export async function saveProductionReview(
  input: { id: string; outcome: string; items: unknown; revision: string | null },
  user: string | null,
  printer?: string,
) {
  const { id, outcome, items, revision } = input;
  if (
    !uuid.test(id) ||
    !["good", "failed"].includes(outcome) ||
    (revision !== null && (typeof revision !== "string" || !Number.isFinite(Date.parse(revision))))
  )
    throw new AutomationError("Ungültige Bewertung.");
  const parts = outcome === "good" ? checkedParts(items) : [];
  if (!parts) throw new AutomationError("Bitte Bauteil und eine positive ganze Stückzahl angeben.");
  let update = createSupabaseAdminClient()
    .from("printer_production")
    .update({ outcome, items: parts, reviewed_at: new Date().toISOString(), reviewed_by: user })
    .eq("id", id)
    .eq("machine_failed", false);
  if (printer) update = update.eq("printer_id", printer);
  update =
    revision === null
      ? update.eq("outcome", "pending").is("reviewed_at", null)
      : update.eq("reviewed_at", revision);
  const { data, error } = await update.select("id").maybeSingle();
  if (error) throw error;
  if (!data)
    throw new AutomationError(
      "Das Ergebnis wurde bereits erfasst oder geändert. Bitte die Liste aktualisieren.",
      409,
    );
}
