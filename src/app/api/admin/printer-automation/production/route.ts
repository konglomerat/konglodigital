import { NextResponse, type NextRequest } from "next/server";
import { fetchPrinterMetadataCached } from "@/lib/bambu-cloud";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { adminAutomationRequest, AutomationError } from "@/lib/printer-automation/auth";
import { saveProductionReview } from "@/lib/printer-automation/production-review";
import { partTitle } from "@/lib/printer-automation/production-parts";
import { layoutFields, productionLayout } from "@/lib/printer-automation/production-layout";
import { readLimitedBody } from "@/lib/printer-automation/templates";

export const runtime = "nodejs";
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const fields =
  "id,printer_id,title,outcome,machine_failed,template_id,finished_at,time_is_start,reviewed_at,items,plate_items,plate_checked_at";

export const GET = (request: NextRequest) =>
  adminAutomationRequest(request, async () => {
    const params = request.nextUrl.searchParams;
    const db = createSupabaseAdminClient();
    const id = params.get("id");
    if (id) {
      if (!uuid.test(id)) throw new AutomationError("Ungültiger Druck.");
      const { data: row, error } = await db
        .from("printer_production")
        .select(layoutFields)
        .eq("id", id)
        .maybeSingle();
      if (error) throw error;
      if (!row) throw new AutomationError("Druck nicht gefunden.", 404);
      const parts = await productionLayout(row);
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
    const input = JSON.parse((await readLimitedBody(request.body, 32_768)).toString());
    await saveProductionReview(input, user);
    return NextResponse.json({ ok: true });
  });
