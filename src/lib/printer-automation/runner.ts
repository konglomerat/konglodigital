import { randomUUID } from "node:crypto";
import { fetchPrintersFromCloud } from "@/lib/bambu-cloud";
import type { BambuPrinter } from "@/lib/bambu";
import { can } from "@/lib/access/access";
import { loadAccessOf } from "@/lib/access/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { capturePrinterImage, dispatchPrint, positionForCamera, getBridgeHealth } from "./bridge";
import {
  confirmClearBed, isFreshIdle, isFreshPrinterState, normalizePrinterModel, needsCameraPosition,
  observeIdle, occupiedCheckDueAt, recordBedVerdict, uncertainRetryMinutes,
} from "./decision";
import { notifySeriesClearance } from "./print-monitor";
import { saveLastPrinterPhoto } from "./local-state";
import { inspectPrinterBed, printerBedVisionModel } from "./vision";
import { AUTOMATION_BUCKET, MAX_IMAGE_AGE_MS, type Automation, type PhotoBedCheck, type PrintTemplate } from "./types";

import { colorMatches, DEFAULT_MATERIAL, parseMaterialRequirement, selectMaterial } from "./material";
import { plateMaterial, validatePrintMaterial } from "./templates";

function uncertainMessage(automation: Automation, minutes: number | null) {
  if (minutes !== null) return `Kamerabild unklar. Nächste Prüfung frühestens ${minutes} Minuten nach der letzten Aufnahme.`;
  const resume = automation.mode === "observe" ? "Testbetrieb erneut speichern."
    : automation.last_run_id ? "Abräumen bestätigen oder Serie pausieren und fortsetzen."
    : "Serie pausieren und fortsetzen.";
  return `Kamerabild weiter unklar. Automatische Bildprüfung gestoppt. Bitte Druckbett und Kamerasicht prüfen. ${resume}`;
}

async function inspectFreshBed(printerId: string, trigger: "worker" | "clearance", canPosition = false) {
  const image = await capturePrinterImage(printerId, "worker");
  let assessment: Pick<PhotoBedCheck, "model" | "checkedAt" | "verdict"> | undefined;
  try {
    const verdict = await inspectPrinterBed(image.jpeg, printerId, trigger, canPosition);
    assessment = { verdict, model: printerBedVisionModel(), checkedAt: new Date().toISOString() };
    return { image, verdict };
  } finally {
    // Publish the frame and its verdict together so the dashboard cannot race the worker analysis.
    await saveLastPrinterPhoto(printerId, image.jpeg, image.capturedAt, "camera-service", assessment)
      .catch(() => console.error("Could not save worker camera photo", printerId));
  }
}

async function deliverClearanceNotice(db: ReturnType<typeof createSupabaseAdminClient>, automation: Automation, token: string, name: string) {
  if (automation.clearance_notice_revision !== automation.revision || !automation.last_run_id
    || automation.mode !== "armed" || automation.series_paused || automation.remaining_runs < 1) return;

  // Commit the claim before sending. Telegram sendMessage has no idempotency key.
  const { data, error } = await db.from("printer_automations").update({ clearance_notice_revision: null })
    .eq("printer_id", automation.printer_id).eq("revision", automation.revision).eq("last_run_id", automation.last_run_id)
    .eq("phase", "watching").eq("mode", "armed").eq("series_paused", false)
    .eq("lease_token", token).gt("lease_until", new Date().toISOString())
    .eq("clearance_notice_revision", automation.revision).select("remaining_runs").maybeSingle();
  if (error) throw error;
  if (!data) return;
  const delivery = await notifySeriesClearance(name, data.remaining_runs, automation.last_run_id, automation.revision);
  if (delivery === "rejected") {
    const { error: retryError } = await db.from("printer_automations").update({ clearance_notice_revision: automation.revision })
      .eq("printer_id", automation.printer_id).eq("revision", automation.revision).eq("last_run_id", automation.last_run_id)
      .eq("phase", "watching").eq("mode", "armed").is("clearance_notice_revision", null);
    if (retryError) throw retryError;
  } else if (delivery === "unknown") {
    console.warn("Telegram clearance notice delivery unconfirmed", automation.last_run_id);
  }
}

export async function runAutomationTick() {
  const db = createSupabaseAdminClient();
  const { data: active, error } = await db.from("printer_automations").select("printer_id").neq("mode", "off");
  if (error) throw new Error("Automation database unavailable");
  if (!active?.length) return [];
  // Fetch live status once per tick; never rely on browser polling.
  const [printers, bridge] = await Promise.all([fetchPrintersFromCloud().catch(() => [] as BambuPrinter[]), getBridgeHealth()]);
  const results = await Promise.allSettled(active.map(async ({ printer_id: printerId }) => {
    const token = randomUUID();
    const { data, error: claimError } = await db.rpc("claim_printer_automation", { p_printer: printerId, p_token: token });
    if (claimError) throw new Error("Automation claim failed");
    if (!data?.printer_id) return { printerId, result: "busy" };
    const automation = data as Automation;
    const save = async (patch: Partial<Automation>) => {
      const { data: changed, error: saveError } = await db.from("printer_automations")
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq("printer_id", printerId).eq("lease_token", token).eq("revision", automation.revision)
        .gt("lease_until", new Date().toISOString()).select("printer_id");
      if (saveError) throw new Error("Automation state could not be saved");
      return Boolean(changed?.length);
    };
    const updateRun = async (state: string, message: string, runId = automation.last_run_id) => {
      if (runId) {
        const { error: runError } = await db.from("printer_automation_runs").update({ state, message }).eq("id", runId);
        if (runError) throw new Error("Run receipt could not be saved");
      }
    };
    let dispatchReserved = false;
    let reservedId: string | undefined;
    const retryMinutes = uncertainRetryMinutes(automation.last_verdict);
    // Keep inconclusive results across gaps in telemetry, but never carry over a clearance.
    const pendingVerdict = retryMinutes === 0 ? null : automation.last_verdict;
    let checkingClearance = false;
    try {
      const printer = printers.find(p => p.id === printerId);
      const now = Date.now();
      if (automation.phase === "blocked") {
        await save({ mode: "off", idle_since: null, clear_since: null });
        return { printerId, result: "blocked" };
      }
      if (automation.phase === "awaiting_start" || automation.phase === "printing") {
        const fresh = isFreshPrinterState(printer, now);
        const expectedJob = Boolean(automation.last_run_id && printer?.jobName?.includes(automation.last_run_id));
        if (fresh && printer?.status === "printing" && expectedJob) {
          await updateRun("printing", "Drucker bestätigt den gestarteten Auftrag.");
          await save({ phase: "printing", last_message: "Folgedruck läuft. Weitere Starts warten auf dessen Abschluss." });
        } else if (fresh && expectedJob && (printer?.status === "paused" || ["PAUSE", "PAUSED"].includes(printer?.rawStatus ?? ""))) {
          await save({ phase: "printing", last_message: "Der aktuelle Druck ist pausiert. Die Serie wartet auf diesen Auftrag." });
        } else if (automation.phase === "printing" && fresh && printer?.status === "idle" && automation.last_run_id
          && (printer.finishedJobName === "" || printer.finishedJobName?.includes(automation.last_run_id))) {
          await updateRun("completed", "Druck beendet; vor dem nächsten Druck muss das Bett erneut frei sein.");
          await save({ phase: "watching",
            clearance_notice_revision: automation.mode === "armed" && automation.remaining_runs > 0 ? automation.revision : null,
            mode: automation.remaining_runs > 0 ? automation.mode : "off",
            idle_since: null, clear_since: null, last_verdict: null, last_image_hash: null,
            last_observed_at: null, last_message: automation.remaining_runs > 0 ? "Druck beendet. Warte auf 15 Minuten Leerlauf und ein freies Bett." : "Alle freigegebenen Drucke sind abgeschlossen." });
        } else if ((automation.phase === "printing" && fresh && printer?.status === "idle")
          || (fresh && printer && ["error", "paused"].includes(printer.status))
          || (fresh && printer?.status === "printing" && !expectedJob)
          || (automation.phase === "awaiting_start" && now - Date.parse(automation.dispatched_at ?? "") > 180_000)) {
          await updateRun("unknown", "Auftrag konnte nicht eindeutig bestätigt werden. Vor erneutem Aktivieren am Drucker prüfen.");
          await save({ mode: "off", phase: "blocked", last_message: "Druckstart oder Druckverlauf unklar. Bitte den Drucker und das letzte Ergebnis prüfen." });
        }
        return { printerId, result: "monitoring-dispatch" };
      }

      const { data: owner } = automation.authorized_by
        ? await db.auth.admin.getUserById(automation.authorized_by) : { data: { user: null } };
      if (!owner.user || !can(await loadAccessOf(db, owner.user), "ressort.admin")) {
        await save({ mode: "off", idle_since: null, clear_since: null, last_message: "Die Admin-Freigabe ist nicht mehr gültig." });
        return { printerId, result: "authorization-revoked" };
      }
      if (printer?.status === "idle" && isFreshPrinterState(printer, now) && automation.last_verdict?.state !== "empty") {
        await deliverClearanceNotice(db, automation, token, printer.name).catch(() => {
          console.error("Could not process Telegram clearance notice", automation.last_run_id);
        });
      }
      const idle = observeIdle(automation, printer, now);
      const checkKey = `${automation.last_run_id}:${automation.revision}`;
      if (automation.camera_position === `pending:${checkKey}`) {
        await save({ mode: "off", phase: "blocked", clear_since: null,
          last_message: "Kamerafahrt unbestätigt. Bitte den A1 Mini prüfen und die Serie erneut freigeben." });
        return { printerId, result: "position-unconfirmed" };
      }
      if (Date.parse(automation.camera_settle_until ?? "") > now) return { printerId, result: "camera-settling" };
      if (automation.clearance_check === `pending:${checkKey}` && printer?.status === "idle" && isFreshPrinterState(printer, now)) {
        checkingClearance = true;
        const { image, verdict } = await inspectFreshBed(printerId, "clearance");
        await save({ clearance_check: `checked:${checkKey}`, idle_since: idle.idleSince,
          last_observed_at: idle.idleSince ? printer.statusObservedAt! : null, clear_since: null,
          last_image_at: image.capturedAt, last_image_hash: image.hash, last_verdict: recordBedVerdict(null, verdict),
          last_message: `Kameraprüfung nach dem Abräumen: ${verdict.reason}` });
        return { printerId, result: "clearance-checked" };
      }
      if (retryMinutes === null) {
        await save({ idle_since: idle.idleSince, last_observed_at: idle.idleSince ? printer!.statusObservedAt! : null,
          clear_since: null, last_message: uncertainMessage(automation, null) });
        return { printerId, result: "waiting-confirmation" };
      }
      if (!idle.ready) {
        await save({ idle_since: idle.idleSince, last_observed_at: isFreshIdle(printer, now) ? printer!.statusObservedAt! : null,
          clear_since: null, last_verdict: pendingVerdict,
          last_message: idle.idleSince ? "Warte auf 15 Minuten durchgehend beobachteten Leerlauf." : "Warte auf einen aktuellen, fehlerfreien Leerlaufstatus." });
        return { printerId, result: "waiting" };
      }
      const requirement = parseMaterialRequirement(automation.material_requirement ?? DEFAULT_MATERIAL);
      const material = selectMaterial(printer?.materialInventory, requirement, Date.now());
      if (!material.ready) {
        await save({ clear_since: null, last_verdict: pendingVerdict, last_observed_at: printer!.statusObservedAt!, last_message: material.message });
        return { printerId, result: "material-unavailable" };
      }
      const capability = bridge.printers.find(p => p.id === printerId);
      if (!bridge.connected || !capability?.camera) {
        await save({ clear_since: null, last_verdict: pendingVerdict, last_observed_at: printer!.statusObservedAt!, last_message: "Kamera-Verbindung fehlt. Kein Start möglich." });
        return { printerId, result: "camera-unavailable" };
      }
      if (now < occupiedCheckDueAt(automation)) {
        await save({ last_observed_at: printer!.statusObservedAt!, clear_since: null });
        return { printerId, result: "waiting-occupied" };
      }
      if (retryMinutes && now < Date.parse(automation.last_image_at ?? "") + retryMinutes * 60_000) {
        await save({ last_observed_at: printer!.statusObservedAt!, clear_since: null,
          last_message: uncertainMessage(automation, retryMinutes) });
        return { printerId, result: "waiting-uncertain" };
      }
      const canPosition = !!capability.canPosition && automation.mode === "armed" && !automation.series_paused
        && process.env.PRINTER_AUTOMATION_LIVE_ENABLED === "true" && normalizePrinterModel(printer!.model) === "A1MINI"
        && automation.camera_position !== `done:${checkKey}`;
      const { image, verdict } = await inspectFreshBed(printerId, "worker", canPosition);
      if (canPosition && verdict.state === "uncertain" && Date.now() - Date.parse(image.capturedAt) < MAX_IMAGE_AGE_MS) {
        const latest = (await fetchPrintersFromCloud()).find(p => p.id === printerId);
        if (latest && needsCameraPosition(automation, latest, verdict, Date.now())) {
          // Claim once per plate before any external side effect, including across worker restarts.
          if (!await save({ camera_position: `pending:${checkKey}`, clear_since: null, last_verdict: null, last_image_hash: null,
            lease_until: new Date(Date.now() + 130_000).toISOString(), last_message: "A1 Mini fährt in Kameraposition." })) {
            return { printerId, result: "configuration-changed" };
          }
          const receipt = await positionForCamera(printerId, checkKey, image.capturedAt,
            verdict.cameraView === "limitedTravel" ? latest.finishedJobName! : null).catch(() => "unknown");
          await save({ camera_position: `done:${checkKey}`, last_observed_at: latest.statusObservedAt,
            camera_settle_until: receipt === "accepted" ? new Date(Date.now() + 45_000).toISOString() : null,
            ...(receipt === "unknown" ? { mode: "off", phase: "blocked" } : {}),
            last_message: receipt === "accepted" ? "Kameraposition angefahren. Die nächste Prüfung verwendet ein neues Bild."
              : receipt === "rejected" ? "Keine Kamerafahrt. Der A1 Mini war bei der Gegenprüfung nicht fahrbereit."
              : "Kamerafahrt unbestätigt. Bitte den A1 Mini prüfen und die Serie erneut freigeben." });
          return { printerId, result: `camera-position-${receipt}` };
        }
      }
      const clear = confirmClearBed(automation, verdict, image, Date.now());
      const recorded = recordBedVerdict(automation.last_verdict, verdict);
      const nextDelay = uncertainRetryMinutes(recorded);
      const saved = await save({ idle_since: idle.idleSince, last_observed_at: printer!.statusObservedAt!,
        clear_since: clear.clearSince, last_image_hash: image.hash, last_image_at: image.capturedAt,
        last_verdict: recorded,
        last_message: nextDelay !== 0 ? uncertainMessage(automation, nextDelay)
          : clear.ready ? "Druckbett zweimal als frei erkannt." : clear.clearSince ? "Erstes freies Bild. Warte auf eine zweite aktuelle Aufnahme." : verdict.reason });
      if (!saved || !clear.ready) return { printerId, result: "checked" };
      const { data: templateData, error: templateError } = await db.from("printer_automation_templates").select("*").eq("id", automation.template_id).single();
      if (templateError || !templateData) throw new Error("Template missing");
      const template = templateData as PrintTemplate;
      if (template.printer_id !== printerId || normalizePrinterModel(template.model) !== normalizePrinterModel(printer!.model)) throw new Error("Printer model mismatch");
      const { data: file, error: fileError } = await db.storage.from(AUTOMATION_BUCKET).download(template.storage_path);
      if (fileError || !file) throw new Error("Template download failed");
      const bytes = Buffer.from(await file.arrayBuffer());
      // Status may have changed during camera/vision/file IO. Fetch it again.
      const finalPrinter = (await fetchPrintersFromCloud()).find(p => p.id === printerId);
      if (!isFreshIdle(finalPrinter, Date.now()) || Date.now() - Date.parse(image.capturedAt) > MAX_IMAGE_AGE_MS) {
        await save({ idle_since: null, clear_since: null, last_message: "Status oder Bild ist nicht mehr aktuell. Prüfung beginnt erneut." });
        return { printerId, result: "recheck-failed" };
      }
      const layout = plateMaterial(bytes, template.model, template.plate);
      const inventory = finalPrinter?.materialInventory;
      if (!layout || !inventory?.nozzles.some(n => n.extruder === layout.extruder && n.diameter === layout.nozzle)) {
        await save({ clear_since: null, last_message: "Die für diese Platte vorgesehene Düse ist nicht bestätigt." });
        return { printerId, result: "material-recheck-failed" };
      }
      const compatible = inventory && { ...inventory, slots: inventory.slots.filter(s => s.extruder === layout.extruder
        && s.profile === layout.profile && (!layout.color || colorMatches(s.color, layout.color))) };
      const finalMaterial = selectMaterial(compatible, requirement, Date.now());
      const materialError = finalMaterial.slot
        ? validatePrintMaterial(bytes, template.file_name, template.model, template.plate, requirement, finalMaterial.slot, layout)
        : finalMaterial.message;
      if (!finalMaterial.ready || materialError) {
        await save({ clear_since: null, last_message: materialError ?? finalMaterial.message });
        return { printerId, result: "material-recheck-failed" };
      }
      if (automation.mode === "observe") {
        await save({ last_message: "Test erfolgreich: Die Bedingungen für einen Start sind erfüllt. Testbetrieb startet keinen Druck." });
        return { printerId, result: "would-start" };
      }
      if (process.env.PRINTER_AUTOMATION_LIVE_ENABLED !== "true" || !capability.canStart) {
        await save({ mode: "off", clear_since: null, last_message: "Automatischer Druckstart ist auf dem Server noch nicht freigegeben." });
        return { printerId, result: "start-unavailable" };
      }
      const runId = randomUUID();
      const { data: reserved, error: reserveError } = await db.rpc("reserve_printer_automation_run", {
        p_printer: printerId, p_token: token, p_revision: automation.revision, p_run: runId,
      });
      if (reserveError) throw new Error("Dispatch reservation failed");
      if (!reserved) return { printerId, result: "configuration-changed" };
      dispatchReserved = true;
      reservedId = runId;
      const receipt = await dispatchPrint(runId, template, bytes, image.capturedAt, { requirement, slot: finalMaterial.slot!, nozzles: inventory!.nozzles, observedAt: finalPrinter!.materialInventory!.observedAt });
      const message = receipt === "accepted" ? "Start übermittelt. Warte auf Bestätigung des Auftrags durch den Drucker."
        : receipt === "rejected" ? "Drucker hat den Start abgelehnt. Einrichtung prüfen." : "Rückmeldung zum Druckstart unklar. Kein automatischer Wiederholungsversuch.";
      await updateRun(receipt, message, runId);
      await save({ last_message: message, ...(receipt === "accepted" ? {} : { mode: "off", phase: "blocked" }) });
      return { printerId, result: receipt };
    } catch {
      await save({ clear_since: null, last_verdict: pendingVerdict,
        // A failed manual inspection must not remain pending and retry on every tick.
        ...(checkingClearance ? { clearance_check: null } : {}),
        ...(dispatchReserved ? { mode: "off", phase: "blocked" } : { idle_since: null, last_observed_at: null }),
        last_message: dispatchReserved ? "Druckstart unklar. Vor erneutem Aktivieren am Drucker prüfen." : "Prüfung fehlgeschlagen. Kein Druckstart; Leerlaufprüfung beginnt erneut." });
      if (dispatchReserved) await updateRun("unknown", "Verbindung nach Startreservierung unterbrochen. Nicht automatisch erneut senden.", reservedId);
      return { printerId, result: "failed" };
    } finally {
      await db.from("printer_automations").update({ lease_token: null, lease_until: null }).eq("printer_id", printerId).eq("lease_token", token);
    }
  }));
  return results.map(r => r.status === "fulfilled" ? r.value : { result: "failed" });
}
