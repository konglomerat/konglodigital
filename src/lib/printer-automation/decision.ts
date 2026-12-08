import type { BambuPrinter } from "@/lib/bambu";
import {
  IDLE_MS, MAX_IMAGE_AGE_MS, MAX_OBSERVATION_GAP_MS,
  MAX_STATUS_AGE_MS, MIN_CLEAR_INTERVAL_MS,
  type Automation, type BedVerdict,
} from "./types";

export function isFreshPrinterState(printer: BambuPrinter | undefined, now: number) {
  const observed = Date.parse(printer?.statusObservedAt ?? "");
  return Boolean(printer && printer.liveStateConfirmed === true && printer.statusSource === "live"
    && !printer.statusStale && Number.isFinite(observed)
    && observed <= now + 2_000 && now - observed <= MAX_STATUS_AGE_MS);
}

export function isFreshIdle(printer: BambuPrinter | undefined, now: number) {
  return isFreshPrinterState(printer, now) && printer?.status === "idle" && !printer.nativeDetection?.findings.length;
}

export function observeIdle(automation: Automation, printer: BambuPrinter | undefined, now: number) {
  const previous = Date.parse(automation.last_observed_at ?? "");
  const idle = Date.parse(automation.idle_since ?? "");
  if (!isFreshIdle(printer, now)) return { idleSince: null, ready: false };
  const observed = Date.parse(printer!.statusObservedAt!);
  const continuous = Number.isFinite(previous) && previous <= observed
    && observed - previous <= MAX_OBSERVATION_GAP_MS && now - previous <= MAX_OBSERVATION_GAP_MS
    && Number.isFinite(idle) && idle <= previous;
  const idleSince = continuous ? automation.idle_since! : new Date(observed).toISOString();
  return { idleSince, ready: observed - Date.parse(idleSince) >= IDLE_MS };
}

const occupiedDelays = [60_000, 120_000, 300_000];
function occupiedCheckCount(automation: Automation) {
  if (automation.last_verdict?.state !== "occupied") return 0;
  return Math.min(occupiedDelays.length, Math.max(1, automation.last_verdict.occupiedChecks ?? 1));
}

export function recordBedVerdict(automation: Automation, verdict: BedVerdict) {
  if (verdict.state !== "occupied") return verdict;
  return { ...verdict, occupiedChecks: Math.min(occupiedDelays.length, occupiedCheckCount(automation) + 1) };
}

export function occupiedCheckDueAt(automation: Automation) {
  const count = occupiedCheckCount(automation);
  return count ? Date.parse(automation.last_image_at ?? "") + occupiedDelays[count - 1] : 0;
}

export function isClearBed(verdict: BedVerdict) {
  return verdict.state === "empty" && Number.isFinite(verdict.confidence)
    && verdict.confidence >= 0.95 && verdict.confidence <= 1
    && verdict.fullBedVisible === true && verdict.platePresent === true
    && verdict.personOrHandVisible === false;
}

export function confirmClearBed(automation: Automation, verdict: BedVerdict, image: {
  capturedAt: string; hash: string;
}, now: number) {
  const captured = Date.parse(image.capturedAt);
  const previous = Date.parse(automation.clear_since ?? "");
  const fresh = Number.isFinite(captured) && captured <= now + 2_000
    && now - captured <= MAX_IMAGE_AGE_MS;
  if (!fresh || !isClearBed(verdict)) return { clearSince: null, ready: false };
  // An identical frame cannot prove the camera is still delivering fresh images.
  if (image.hash === automation.last_image_hash) return { clearSince: null, ready: false };
  const continuous = isClearBed(automation.last_verdict ?? {
    state: "uncertain", confidence: 0, fullBedVisible: false,
    platePresent: false, personOrHandVisible: false, reason: "",
  }) && Number.isFinite(previous) && captured > previous
    && captured - previous <= MAX_OBSERVATION_GAP_MS;
  return {
    clearSince: continuous ? automation.clear_since : image.capturedAt,
    ready: continuous && captured - previous >= MIN_CLEAR_INTERVAL_MS,
  };
}

export function normalizePrinterModel(value: string) {
  const normalized = value.toUpperCase().replace(/BAMBU\s*LAB/g, "").replace(/[^A-Z0-9]/g, "");
  const aliases: Record<string, string> = { A1MINI: "A1MINI", A1M: "A1MINI", N1: "A1MINI", C11: "P1S", P1S: "P1S", N2S: "A1", A1: "A1", H2D: "H2D" };
  return aliases[normalized] ?? normalized;
}

export function needsCameraPosition(automation: Automation, printer: BambuPrinter, verdict: BedVerdict, now: number) {
  if (normalizePrinterModel(printer.model) !== "A1MINI" || !isFreshIdle(printer, now)
    || automation.phase !== "watching" || automation.mode !== "armed" || automation.series_paused || automation.remaining_runs < 1
    || verdict.state !== "uncertain" || !verdict.platePresent || verdict.personOrHandVisible) return false;
  if (verdict.cameraView === "clearTravel") return true;
  const age = now - Date.parse(automation.clearance_requested_at ?? "");
  return verdict.cameraView === "limitedTravel" && !!automation.last_run_id
    && printer.finishedJobName === `konglo-${automation.last_run_id}`
    && automation.clearance_check === `checked:${automation.last_run_id}:${automation.revision}`
    && age >= 0 && age <= 30 * 60_000;
}
