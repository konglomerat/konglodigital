import { NextResponse, type NextRequest } from "next/server";
import { fetchHistoryPrintArchive, fetchPrinterMetadataCached } from "@/lib/bambu-cloud";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { adminAutomationRequest, AutomationError } from "@/lib/printer-automation/auth";
import { checkedParts, partTitle, plateParts } from "@/lib/printer-automation/production-parts";
import { storedBytes, storedTemplate } from "@/lib/printer-automation/template-choice";
import { readLimitedBody } from "@/lib/printer-automation/templates";
import { MAX_TEMPLATE_BYTES } from "@/lib/printer-automation/types";

export const runtime = "nodejs";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const fields =
  "id,printer_id,title,outcome,machine_failed,template_id,finished_at,time_is_start,reviewed_at,items";

export const GET = (request: NextRequest) =>
  adminAutomationRequest(request, async () => {
    const params = request.nextUrl.searchParams;
    const db = createSupabaseAdminClient();
    const id = params.get("id");
    if (id) {
      if (!uuid.test(id)) throw new AutomationError("Ungültiger Druck.");
      const { data: row, error } = await db
        .from("printer_production")
        .select("title,template_id,task_id,printer_id")
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (!row) throw new AutomationError("Druck nicht gefunden.", 404);
      let parts: ReturnType<typeof plateParts> = [];
      try {
        if (row.template_id) {
          const template = await storedTemplate(row.template_id);
          parts = plateParts(await storedBytes(template), template.plate, template.name);
        } else if (row.task_id) {
          const archive = await fetchHistoryPrintArchive(row.printer_id, row.task_id);
          if (archive)
            parts = plateParts(
              await readLimitedBody(archive.body, MAX_TEMPLATE_BYTES),
              archive.plate,
              row.title,
            );
        }
      } catch {
        /* The operator can count the physical parts when the slice is unavailable. */
      }
      return NextResponse.json({ parts, name: partTitle(row.title) });
    }
    const filter = params.get("filter") || "pending";
    const page = Number(params.get("page") || 0);
    if (
      !["pending", "good", "failed"].includes(filter) ||
      !Number.isSafeInteger(page) ||
      page < 0 ||
      page > 100000
    )
      throw new AutomationError("Ungültige Ergebnisauswahl.");
    const [rows, stock, counts, printers] = await Promise.all([
      db
        .from("printer_production")
        .select(fields)
        .eq("outcome", filter)
        .order("finished_at", { ascending: false })
        .order("id")
        .range(page * 20, page * 20 + 19),
      db.from("printer_production_stock").select("*").order("part"),
      Promise.all(
        ["pending", "good", "failed"].map((outcome) =>
          db.from("printer_production").select("id", { count: "exact", head: true }).eq("outcome", outcome),
        ),
      ),
      fetchPrinterMetadataCached().catch(() => []),
    ]);
    if (rows.error || stock.error || counts.some((c) => c.error))
      throw new AutomationError("Produktionsbestand momentan nicht abrufbar.", 503);
    return NextResponse.json({
      rows: rows.data,
      stock: stock.data,
      counts: counts.map((c) => c.count),
      printers: Object.fromEntries(printers.map((p) => [p.id, p.name])),
    });
  });

export const POST = (request: NextRequest) =>
  adminAutomationRequest(request, async (user) => {
    const { id, outcome, items, revision } = JSON.parse(
      (await readLimitedBody(request.body, 32_768)).toString(),
    );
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
    return NextResponse.json({ ok: true });
  });
