import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { can } from "@/lib/access/access";
import { loadAccessOf } from "@/lib/access/server";
import { fetchPrinterMetadataCached, fetchPrintersFromCloud } from "@/lib/bambu-cloud";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { AutomationError, validWorkerSecret } from "@/lib/printer-automation/auth";
import { capturePrinterImage, controlPrint, getBridgeHealth } from "@/lib/printer-automation/bridge";
import { isFreshIdle, isFreshPrinterState, normalizePrinterModel } from "@/lib/printer-automation/decision";
import {
  checkDestination,
  dueEntries,
  recordReceipt,
  syncPrintInventory,
} from "@/lib/printer-automation/inventory";
import { DEFAULT_MATERIAL, parseMaterialRequirement } from "@/lib/printer-automation/material";
import { displayJobName } from "@/lib/printer-automation/presentation";
import { readCompletionPhoto } from "@/lib/printer-automation/local-state";
import { layoutFields, productionLayout } from "@/lib/printer-automation/production-layout";
import { recordFinishedPrint } from "@/lib/printer-automation/production-observer";
import { partTitle } from "@/lib/printer-automation/production-parts";
import { loadAutomationData } from "@/lib/printer-automation/store";
import { preparedDirectory } from "@/lib/printer-automation/prepared-templates";
import { preparedChoices, resolveTemplate, storedPreview, storedTemplate } from "@/lib/printer-automation/template-choice";
import { readLimitedBody } from "@/lib/printer-automation/templates";

export const runtime = "nodejs";
export const maxDuration = 150;
const headers = { "Cache-Control": "private, no-store" };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const json = (body: unknown) => NextResponse.json(body, { headers });
const conflict = () => new AutomationError("Stand geändert. Bitte neu laden und prüfen.", 409);
const live = () => process.env.PRINTER_AUTOMATION_LIVE_ENABLED === "true";
const frames = new Map<string, ReturnType<typeof capturePrinterImage>>();

async function overview() {
  const db = createSupabaseAdminClient();
  const [cloud, bridge, stored, choices, pending, queue] = await Promise.all([
    fetchPrintersFromCloud().catch(() => []),
    getBridgeHealth(),
    loadAutomationData(),
    preparedChoices(),
    db
      .from("printer_production")
      .select("id,title,printer_id,finished_at")
      .eq("outcome", "pending")
      .eq("machine_failed", false)
      .order("finished_at", { ascending: false })
      .limit(1000),
    db.from("printer_inventory_queue").select("id", { count: "exact", head: true }).is("booked_at", null),
  ]);
  if (pending.error || queue.error) throw new Error();
  const printers = await fetchPrinterMetadataCached();
  return json({
    outstanding: queue.count,
    printers: printers.map(({ id, name, model }) => {
      const p = cloud.find((row) => row.id === id);
      const cap = bridge.printers.find((row) => row.id === id);
      const a = stored.automations.find((row) => row.printer_id === id);
      const fresh = isFreshPrinterState(p, Date.now());
      const templates = [...choices.filter((t) => t.loopSupported), ...stored.templates]
        .filter((t) => normalizePrinterModel(t.model) === normalizePrinterModel(model))
        .map(({ id, name, plate }) => ({ id, name, plate }));
      return {
        id,
        name,
        model,
        templates,
        camera: !!cap?.camera,
        status: p?.status ?? "unknown",
        fresh,
        progress: p?.progress,
        minutes: p?.remainingMinutes,
        job: displayJobName(p?.jobName),
        jobKey:
          live() && fresh && cap?.canControl && ["printing", "paused"].includes(p!.status)
            ? p?.controlJobKey
            : null,
        revision: a?.revision ?? 0,
        mode: a?.mode ?? "off",
        phase: a?.phase ?? "watching",
        paused: a?.series_paused,
        remaining: a?.remaining_runs,
        endless: a?.endless,
        message: a?.last_message,
        material: a?.material_requirement ?? DEFAULT_MATERIAL,
        template: a?.template_id,
        canStart: !!(live() && cap?.camera && cap.canStart && isFreshIdle(p, Date.now())),
        pending: pending.data
          .filter((row) => row.printer_id === id)
          .map((row) => ({
            id: row.id,
            title: displayJobName(row.title),
            finished: row.finished_at,
          })),
      };
    }),
  });
}

async function bookingStatus(job: string) {
  const db = createSupabaseAdminClient();
  const due = await db
    .from("printer_inventory_queue")
    .select("id")
    .eq("production_id", job)
    .is("booked_at", null);
  return json({ ok: true, queued: !!due.error || !!due.data.length });
}

async function action(req: NextRequest, user: string, relay: boolean) {
  const body = JSON.parse((await readLimitedBody(req.body, 32768)).toString());
  if (body.action === "outbox" || body.action === "receipts") {
    if (!relay) throw new AutomationError("Weiterleitung nicht aktiviert.", 403);
    if (body.action === "outbox") return json({ ok: true, entries: await dueEntries() });
    const results: { id: string; booked: boolean }[] = body.results;
    if (
      (body.job !== undefined && !uuid.test(body.job)) ||
      !Array.isArray(results) ||
      !results.length ||
      results.length > 12 ||
      !results.every((r) => typeof r?.id === "string" && uuid.test(r.id) && typeof r.booked === "boolean")
    )
      throw new AutomationError("Ungültige Buchungsbestätigung.");
    await Promise.all(results.map((r) => recordReceipt(r.id, r.booked)));
    return body.job ? bookingStatus(body.job) : json({ ok: true });
  }
  if (body.action === "overview") return overview();
  if (body.action === "photo") {
    if (!uuid.test(body.job)) throw new AutomationError("Ungültiger Druck.");
    const db = createSupabaseAdminClient();
    const { data: row, error } = await db
      .from("printer_production")
      .select("printer_id,task_id,job_key,finished_at,outcome")
      .eq("id", body.job)
      .maybeSingle();
    if (error) throw error;
    if (!row || (body.printer ? row.printer_id !== body.printer : row.outcome === "pending"))
      throw new AutomationError("Druck nicht gefunden.", 404);
    const photo = await readCompletionPhoto(row);
    if (!photo) return new NextResponse(null, { status: 204, headers });
    return new NextResponse(new Uint8Array(Buffer.from(photo.jpeg, "base64")), {
      headers: { ...headers, "Content-Type": "image/jpeg", "X-Captured-At": photo.capturedAt },
    });
  }
  const printer = (await fetchPrinterMetadataCached()).find((p) => p.id === body.printer);
  if (!printer) throw new AutomationError("Drucker unbekannt.", 404);
  const id = printer.id;
  const db = createSupabaseAdminClient();
  if (body.action === "thumbnail") {
    const key = body.template;
    if (typeof key !== "string") throw new AutomationError("Ungültige Vorlage.");
    const compatible = (model: string) => normalizePrinterModel(model) === normalizePrinterModel(printer.model);
    let png: Uint8Array;
    if (/^local:[a-z0-9_-]{1,200}$/i.test(key)) {
      const row = (await preparedChoices()).find(t => t.id === key && t.loopSupported && compatible(t.model));
      if (!row) throw new AutomationError("Vorlage nicht gefunden.", 404);
      png = await readFile(join(preparedDirectory(), key.slice(6), "vorschau.png"));
    } else {
      if (!uuid.test(key)) throw new AutomationError("Ungültige Vorlage.");
      const row = await storedTemplate(key);
      if (!compatible(row.model)) throw new AutomationError("Vorlage passt nicht zum Drucker.", 409);
      png = await storedPreview(row);
    }
    if (!png.length || png.length > 4 * 1024 * 1024) throw new AutomationError("Ungültige Bildgröße.");
    return new NextResponse(new Uint8Array(png), {
      headers: { ...headers, "Content-Type": "image/png", "X-Content-Type-Options": "nosniff" },
    });
  }
  if (body.action === "camera") {
    const frame =
      frames.get(id) ?? capturePrinterImage(id, "manual-snapshot").finally(() => frames.delete(id));
    frames.set(id, frame);
    const image = await frame;
    return new NextResponse(new Uint8Array(image.jpeg), {
      headers: { ...headers, "Content-Type": "image/jpeg", "X-Captured-At": image.capturedAt },
    });
  }
  if (body.action === "result" || body.action === "review") {
    if (!uuid.test(body.job)) throw new AutomationError("Ungültiger Druck.");
    const { data, error } = await db
      .from("printer_production")
      .select(layoutFields)
      .eq("id", body.job)
      .eq("printer_id", id)
      .eq("outcome", "pending")
      .eq("machine_failed", false)
      .maybeSingle();
    if (error || !data) throw conflict();
    const parts = await productionLayout(data);
    const layout = parts.length ? parts : [{ name: partTitle(data.title), quantity: null }];
    if (body.action === "result") {
      const links = await db
        .from("printer_inventory_parts")
        .select("*")
        .in(
          "part",
          layout.map((p) => p.name),
        );
      if (links.error) throw links.error;
      return json({
        items: layout.map((p) => ({
          ...p,
          resource: links.data.find((r) => r.part === p.name)?.resource_id,
        })),
      });
    }
    const items = [];
    if (body.outcome === "good") {
      if (!Array.isArray(body.items) || body.items.length !== layout.length) throw conflict();
      for (const [i, part] of layout.entries()) {
        const { name, quantity, resource } = body.items[i];
        if (
          part.name !== name ||
          !Number.isSafeInteger(quantity) ||
          quantity < 0 ||
          quantity > (part.quantity ?? 100000)
        )
          throw new AutomationError("Stückzahl und Druckplatte prüfen.");
        if (!quantity) continue;
        if (typeof resource !== "string" || !uuid.test(resource))
          throw new AutomationError("Lagerartikel fehlt.");
        items.push({ name, quantity, resource });
      }
      if (!items.length) throw new AutomationError("Bitte als Fehldruck erfassen.");
      if (!relay) await Promise.all([...new Set(items.map((p) => p.resource))].map(checkDestination));
    } else if (body.outcome !== "failed") throw new AutomationError("Bewertung fehlt.");
    const saved = await db.rpc("tablet_review", {
      p_job: data.id,
      p_printer: id,
      p_user: user,
      p_items: items,
    });
    if (saved.error || !saved.data) throw conflict();
    if (items.length) await syncPrintInventory().catch(() => {});
    return bookingStatus(data.id);
  }

  if (!Number.isSafeInteger(body.revision) || body.revision < 0) throw conflict();
  const series = async (runs: number, template: string | null = null, material: unknown = null) => {
    const result = await db.rpc("tablet_series", {
      p_printer: id,
      p_revision: body.revision,
      p_user: user,
      p_template: template,
      p_runs: runs,
      p_material: material,
      p_ack: body.ack === true,
    });
    if (result.error || !result.data) throw conflict();
  };
  if (body.action === "end") {
    await series(0);
    return json({ ok: true });
  }
  if (!live()) throw new AutomationError("Echtbetrieb ist gesperrt.", 403);
  const p = (await fetchPrintersFromCloud()).find((row) => row.id === id);
  if (!p || !isFreshPrinterState(p, Date.now()))
    throw new AutomationError("Kein aktueller Druckerstatus.", 409);
  if (body.action === "stop" || body.action === "pause" || body.action === "resume") {
    if (!p.controlJobKey || p.controlJobKey !== body.jobKey || !["printing", "paused"].includes(p.status))
      throw conflict();
    const current = await db
      .from("printer_automations")
      .select("mode,revision,phase,last_run_id")
      .eq("printer_id", id)
      .maybeSingle();
    if (current.error || (current.data?.revision ?? 0) !== body.revision) throw conflict();
    if (body.action !== "stop") {
      if (p.status !== (body.action === "pause" ? "printing" : "paused")) throw conflict();
      await controlPrint(id, p.controlJobKey, body.action);
      return json({ ok: true });
    }
    if (current.data?.mode === "armed") await series(0);
    await controlPrint(id, p.controlJobKey, "stop");
    const run = current.data?.last_run_id;
    const task = p.controlJobKey.startsWith("task:") ? p.controlJobKey.slice(5) : undefined;
    const fromSeries =
      run && ["awaiting_start", "printing"].includes(current.data?.phase) && p.jobName?.includes(run);
    if (task || fromSeries) {
      await recordFinishedPrint(
        id,
        fromSeries ? "run:" + run : p.controlJobKey,
        task,
        p.jobName || "Abgebrochener Druck",
        undefined,
        new Date().toISOString(),
        true,
      ).catch(() => console.warn("Druckabbruch wartet auf Abgleich mit der Historie", id));
    }
    return json({ ok: true });
  }
  if (
    body.action !== "start" ||
    !Number.isInteger(body.runs) ||
    body.runs === 0 ||
    body.runs < -1 ||
    body.runs > 100 ||
    typeof body.template !== "string" ||
    !/^(?:[a-f0-9-]{36}|local:[a-z0-9_-]{1,200})$/i.test(body.template)
  )
    throw new AutomationError("Ungültiger Druckauftrag.");
  if (
    !isFreshIdle(p, Date.now()) ||
    !(await getBridgeHealth()).printers.some((r) => r.id === id && r.camera && r.canStart)
  )
    throw new AutomationError("Drucker, Kamera und Freigabe prüfen.", 409);
  const material = parseMaterialRequirement(body.material);
  await series(body.runs, await resolveTemplate(body.template, printer, user), material);
  return json({ ok: true });
}

async function tabletConfig(): Promise<{ userId?: string; token?: string; inventoryViaTablet?: boolean }> {
  const dir = process.env.PRINTER_AUTOMATION_DATA_DIR;
  if (process.env.PRINTER_TABLET_TOKEN || process.env.PRINTER_TABLET_USER_ID || !dir) {
    return {
      token: process.env.PRINTER_TABLET_TOKEN,
      userId: process.env.PRINTER_TABLET_USER_ID,
      inventoryViaTablet: process.env.PRINTER_INVENTORY_VIA_TABLET === "true",
    };
  }
  try {
    return JSON.parse(await readFile(join(dir, "tablet.json"), "utf8"));
  } catch {
    return {};
  }
}

// Dedicated device credential, separate from the terminal, admin cookies and
// worker credentials. The account backing the device must still be authorized.
export async function POST(req: NextRequest) {
  try {
    const { userId: user, token, inventoryViaTablet } = await tabletConfig();
    if (!user || !validWorkerSecret(req.headers.get("authorization"), token))
      throw new AutomationError("Tablet nicht gekoppelt.", 401);
    const db = createSupabaseAdminClient();
    const { data } = await db.auth.admin.getUserById(user);
    if (!data.user || !can(await loadAccessOf(db, data.user), "ressort.admin"))
      throw new AutomationError("Freigabe für dieses Tablet fehlt.", 403);
    return await action(req, user, inventoryViaTablet === true && !process.env.PRINTER_INVENTORY_TOKEN);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof AutomationError ? e.message : "Druckdienst nicht verfügbar. Status prüfen." },
      { status: e instanceof AutomationError ? e.status : 503, headers },
    );
  }
}
