import type { Automation, AutomationOverview } from "./types";

export const printerStatusStyles = {
  printing: "bg-green-700 text-white dark:bg-green-800 dark:text-green-50",
  idle: "bg-blue-100 text-blue-900 dark:bg-blue-950 dark:text-blue-200",
  paused: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  error: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  offline: "bg-slate-200 text-slate-800 dark:bg-slate-800 dark:text-slate-200",
  unknown: "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200",
};

export const printerStatusLabels = {
  idle: "Bereit", printing: "Druckt", paused: "Pausiert", offline: "Offline", error: "Fehler", unknown: "Unbekannt",
};

export function currentPrint(printer: AutomationOverview["printers"][number], automation: Automation | undefined, now: number) {
  const observedAt = Date.parse(printer.statusObservedAt ?? "");
  // UI polling is less strict than the worker's 30-second start gate. This never authorizes a print.
  const stale = Boolean(printer.statusStale || !Number.isFinite(observedAt) || now - observedAt > 90_000 || observedAt > now + 2_000);
  const active = printer.status === "printing" || printer.status === "paused";
  const fromLoop = Boolean(active && !stale && printer.statusSource === "live" && printer.liveStateConfirmed && automation?.last_run_id
    && printer.jobName?.includes(automation.last_run_id));
  return { stale, active, fromLoop, progress: Math.max(0, Math.min(100, Math.round(printer.progress || 0))) };
}

export function loopPhase(automation: Automation | undefined, available: boolean) {
  if (!available) return "Nicht abrufbar";
  if (!automation) return "Nicht eingerichtet";
  if (automation.mode === "off") return "Ausgeschaltet";
  if (automation.series_paused) return "Serie pausiert";
  if (automation.phase === "blocked") return "Prüfung erforderlich";
  if (automation.phase === "awaiting_start") return "Start wird bestätigt";
  if (automation.phase === "printing") return "Druck wird überwacht";
  return automation.mode === "observe" ? "Testbetrieb · ohne Druckstart" : "Wartet auf freien Drucker";
}

export function displayJobName(value?: string) {
  if (!value) return "";
  const name = value.split(/[\\/]/).pop() || value;
  if (/^konglo-[a-f0-9-]{36}(?:\..*)?$/i.test(name)) return "Seriendruck";
  return name.replace(/(?:\.gcode)?\.3mf$|\.gcode$/i, "").replace(/_/g, " ");
}
