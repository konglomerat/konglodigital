"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Button from "@/components/knglmrt/Button";
import PageTitle from "../../components/PageTitle";
import type { Automation, AutomationOverview, TemplateChoice } from "@/lib/printer-automation/types";
import { currentPrint, loopPhase, printerStatusLabels } from "@/lib/printer-automation/presentation";
import { automationApi as api } from "./api";
import { normalizePrinterModel } from "@/lib/printer-automation/decision";
import { usesNativeDetection } from "@/lib/printer-automation/native-detection";
import TemplatePicker from "./TemplatePicker";
import InfoTip from "./InfoTip";
import { TooltipProvider } from "../../components/ui/tooltip";
import JobPreview from "./JobPreview";
import LastPhoto from "./LastPhoto";
import { useCameraSnapshots, type CaptureState } from "./useCameraSnapshots";
import PrintControls from "./PrintControls";
import PrinterHistory from "./PrinterHistory";

import { DEFAULT_MATERIAL, MATERIAL_TYPES, selectMaterial, type MaterialRequirement } from "@/lib/printer-automation/material";

const field = "mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-foreground";
const timestamp = (value: string | null) => value ? new Date(value).toLocaleString("de-DE") : "Noch keine Prüfung";
const statusStyles = { idle: "bg-success-soft text-success", printing: "bg-primary/10 text-primary", paused: "bg-warning-soft text-warning", offline: "bg-muted text-muted-foreground", error: "bg-destructive-soft text-destructive", unknown: "bg-muted text-muted-foreground" };
const runLabels = { dispatching: "Start reserviert", accepted: "Start übermittelt", printing: "Druck läuft", completed: "Abgeschlossen", rejected: "Abgelehnt", unknown: "Ergebnis unklar" };

function PrinterCard({ printer, automation, overview, refresh, now, snapshot, camerasBusy, capture }: {
  printer: AutomationOverview["printers"][number]; automation?: Automation;
  overview: AutomationOverview; refresh: () => Promise<void>; now: number;
  snapshot?: CaptureState; camerasBusy: boolean; capture: (ids: string[]) => Promise<void>;
}) {
  const model = normalizePrinterModel(printer.model);
  const templates = overview.templates.filter(t => model && normalizePrinterModel(t.model) === model);
  const choices: TemplateChoice[] = [
    ...overview.preparedChoices.filter(t => model && normalizePrinterModel(t.model) === model),
    ...templates.map(t => ({ id: t.id, model: t.model, name: t.name, plate: t.plate, loopSupported: true,
      image: `/api/admin/printer-automation/templates?id=${encodeURIComponent(t.id)}` })),
  ];
  const draftKey = `printer-automation:template:${printer.id}`;
  const [draft, setDraft] = useState<string | null>(() => {
    try { return window.localStorage.getItem(draftKey); } catch { return null; }
  });
  const selectTemplate = (id: string | null) => {
    setDraft(id);
    try {
      if (id) window.localStorage.setItem(draftKey, id);
      else window.localStorage.removeItem(draftKey);
    } catch { /* The selection still works for this visit. */ }
  };
  const selected = choices.find(t => t.id === draft) ?? (draft !== "" ? choices.find(t => t.id === automation?.template_id) : undefined);
  const savedTemplate = templates.find(t => t.id === automation?.template_id);
  const activity = currentPrint(printer, automation, now);
  const [editedMaterial, setMaterial] = useState<MaterialRequirement | null>(null);
  const material = editedMaterial ?? automation?.material_requirement ?? DEFAULT_MATERIAL;
  const savedMaterial = automation?.material_requirement ?? DEFAULT_MATERIAL;
  const match = selectMaterial(printer.materialInventory, savedMaterial, now);
  const preview = selectMaterial(printer.materialInventory, material, now);
  const [runs, setRuns] = useState(1);
  const [acknowledge, setAcknowledge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [checkMessage, setCheckMessage] = useState("");
  const [checking, setChecking] = useState(false);
  const checkLock = useRef(false);
  const pendingError = overview.liveEnabled ? printer.pendingPrintError : undefined;
  const recheck = async () => {
    if (checkLock.current) return;
    checkLock.current = true;
    setChecking(true); setCheckMessage("");
    try {
      const result = await api<{ ready: boolean; message: string }>("/recheck", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ printerId: printer.id, expected: pendingError }) });
      let note = result.message;
      if (result.ready && automation?.mode === "armed" && automation.phase === "watching" && !automation.series_paused && automation.remaining_runs > 0) {
        note += " Die Automatik prüft Leerlauf und Druckbett für den vorgemerkten Auftrag.";
      } else if (result.ready && automation?.phase === "blocked") {
        note += " Bitte das Ergebnis des letzten Startversuchs prüfen und die Serie unter „Dauerschleife einrichten / ändern“ erneut freigeben.";
      }
      setCheckMessage(`${new Date().toLocaleTimeString("de-DE")} · ${note}`);
      await refresh();
    } catch (e) { setCheckMessage(e instanceof Error ? e.message : "Prüfung fehlgeschlagen."); }
    finally { checkLock.current = false; setChecking(false); }
  };
  const capability = overview.bridge.printers.find(p => p.id === printer.id);
  const needsReview = Boolean(automation && automation.phase !== "watching");
  const canArm = overview.storage.available && overview.liveEnabled && capability?.canStart && capability.camera;
  const configure = async (mode: Automation["mode"], materialOnly = false) => {
    setBusy(true); setMessage("");
    try {
      await api("", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        printerId: printer.id, templateId: mode === "off" ? automation?.template_id ?? null : selected?.id ?? null, mode, runs, acknowledge, material,
      }) });
      setAcknowledge(false);
      await refresh();
      if (mode !== "off") selectTemplate(null);
      setMessage(materialOnly ? "Materialvorgabe gespeichert." : mode === "off" ? "Automatik ausgeschaltet. Ein bereits übermittelter Druck läuft weiter." : "Gespeichert. Die Leerlaufprüfung beginnt jetzt neu.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Speichern fehlgeschlagen."); }
    finally { setBusy(false); }
  };
  const setSeriesPaused = async (paused: boolean) => {
    if (!automation) return;
    setBusy(true); setMessage("");
    try {
      await api("", { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ printerId: printer.id, revision: automation.revision, paused }) });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Serie konnte nicht geändert werden."); }
    finally { await refresh(); setBusy(false); }
  };
  return <section id={`drucker-${printer.name}`} aria-label={printer.name} className="knglmrt-border min-w-0 rounded-lg bg-card p-3 sm:p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-xl font-bold">{printer.name}</h2><p className="text-sm text-muted-foreground">{printer.model}</p></div>
      <span className={`rounded-full px-3 py-1 text-sm font-bold ${activity.stale ? statusStyles.unknown : statusStyles[printer.status]}`}>
        {activity.stale ? "Zuletzt: " : ""}{printerStatusLabels[printer.status]}
      </span>
    </div>
    <div className="mt-3 grid items-start gap-3 md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
      <LastPhoto printerId={printer.id} name={printer.name} refreshedAt={overview.fetchedAt} canCapture={overview.bridge.connected && Boolean(capability?.camera)} now={now}
        snapshot={snapshot} camerasBusy={camerasBusy} onSnapshot={() => capture([printer.id])} />
      <div className="min-w-0">
        <div className="flex items-start gap-3 rounded-md border border-border p-3">
          {(activity.active || printer.jobName || printer.jobImageUrl) && <JobPreview url={printer.jobImageUrl} title={printer.jobName || "Aktueller Auftrag"} large />}
          <div className="min-w-0 flex-1">
            <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{activity.stale ? "Zuletzt gemeldeter Auftrag" : printer.status === "error" ? "Auftrag mit Fehlermeldung" : "Aktueller Druck"}</h3>
            <p className="mt-2 break-words text-lg font-bold">{printer.jobName || (activity.active ? "Auftragsname nicht gemeldet" : printer.status === "idle" ? "Kein Druck aktiv" : "Kein laufender Auftrag bestätigt")}</p>
            {activity.active && <>
              <div className="mt-3 flex flex-wrap justify-between gap-2 text-sm">
                <span>{activity.progress} %</span>
                {printer.remainingMinutes !== undefined && <span>Restzeit: ca. {printer.remainingMinutes >= 60 ? `${Math.floor(printer.remainingMinutes / 60)} Std. ${printer.remainingMinutes % 60} Min.` : `${printer.remainingMinutes} Min.`}</span>}
              </div>
              <progress aria-label="Druckfortschritt" value={activity.progress} max={100} className="mt-2 h-2 w-full accent-primary" />
              {!!printer.totalLayers && <p className="mt-2 text-sm text-muted-foreground">Schicht {printer.currentLayer ?? "–"} / {printer.totalLayers}</p>}
              <p className="mt-2 text-sm">{activity.fromLoop ? "Dieser Auftrag stammt aus der Dauerschleife." : "Keine bestätigte Zuordnung zur Dauerschleife."}</p>
            </>}
            {printer.statusDetail && <p className={`mt-2 text-sm ${printer.status === "error" ? "text-destructive" : "text-muted-foreground"}`}>{printer.statusDetail}</p>}
            <PrintControls printer={printer} enabled={overview.liveEnabled && !!capability?.canControl && !activity.stale} refresh={refresh} />
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="small" loading={checking} disabled={busy} onClick={recheck}>
                {pendingError ? "Fehler behoben · quittieren und prüfen" : "Drucker erneut prüfen"}
              </Button>
              {checkMessage && <p role="status" className="text-sm">{checkMessage}</p>}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              {printer.statusSource === "unavailable" ? "Status nicht verfügbar" : activity.stale ? "Veralteter Status" : printer.liveStateConfirmed ? "Live vom Drucker" : "Cloud-Status · nicht live bestätigt"}
              {printer.statusObservedAt && <> · {timestamp(printer.statusObservedAt)}</>}
            </p>
          </div>
        </div>
        <div className="mt-3 rounded-md bg-muted px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1"><h3 className="font-bold">Dauerschleife</h3>
              <InfoTip label="Details zur Dauerschleife">Vor jedem neuen Start sind 15 Minuten Leerlauf und ein als frei erkanntes Druckbett erforderlich.
                Letzte Automatikprüfung: {overview.storage.available ? timestamp(automation?.checked_at ?? null) : "Nicht abrufbar"}.
                Leerlauf seit: {!overview.storage.available ? "Nicht abrufbar" : automation?.idle_since ? timestamp(automation.idle_since) : automation?.mode && automation.mode !== "off" ? "Wird noch ermittelt" : "Prüfung nicht aktiv"}.
              </InfoTip>
            </div>
            <span className="text-sm">{loopPhase(automation, overview.storage.available)}</span>
          </div>
          <p className="mt-2 break-words text-lg font-bold">{!overview.storage.available ? "Vorlage nicht abrufbar" : savedTemplate?.name ?? (automation?.template_id ? "Vorlage nicht verfügbar" : "Keine Vorlage hinterlegt")}</p>
          {savedTemplate && <p className="mt-1 break-words text-sm text-muted-foreground">{savedTemplate.file_name} · Platte {savedTemplate.plate}</p>}
          {automation?.mode === "armed" && <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">Noch {automation.remaining_runs} Druckstarts freigegeben</p>
            {automation.remaining_runs > 0 && automation.phase !== "blocked" && <Button size="small" disabled={busy}
              onClick={() => setSeriesPaused(!automation.series_paused)}>{automation.series_paused ? "Serie fortsetzen" : "Serie pausieren"}</Button>}
          </div>}
          {automation?.mode === "armed" && automation.series_paused && <p className="mt-1 text-sm">Weitere Starts pausieren. Ein laufender Druck läuft zu Ende.</p>}
          {automation?.mode === "off" && activity.fromLoop && <p className="mt-2 text-sm">Der laufende Druck wird beendet. Weitere Wiederholungen sind ausgeschaltet.</p>}
          {automation?.last_message && !automation.series_paused && <p className="mt-1 text-sm" aria-live="polite">{automation.last_message}</p>}
        </div>
        <div className="mt-2 rounded-md border border-border px-3 py-2 text-sm">
          <div className="flex items-center gap-1"><h3 className="font-bold">Material</h3>
            <InfoTip label="Details zur Materialzuführung">{savedMaterial.source === "auto" ? "AMS bevorzugt, sonst eingelegte externe Spule." : savedMaterial.source === "ams" ? "Nur AMS." : "Nur eingelegte externe Spule."} Vor jedem Start wird die Zuführung neu geprüft. Das Filamentprofil und die Düse müssen zur Druckdatei passen.</InfoTip>
          </div>
          <p className="mt-2 flex items-center gap-2"><span aria-hidden="true" className="inline-block h-4 w-4 rounded-full border border-border" style={{ backgroundColor: `#${savedMaterial.color}` }} />
            {savedMaterial.type} · {savedMaterial.color === "000000" ? "Schwarz" : `#${savedMaterial.color}`} · Düse {savedMaterial.nozzle.toLocaleString("de-DE")} mm
          </p>
          <p className={`mt-2 ${match.ready ? "text-emerald-800 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}`}>{match.ready ? "Passende Zuführung: " : "Wartet: "}{match.message}</p>
        </div>
        {automation && automation.mode !== "off" && !automation.series_paused && (!automation.checked_at || now - Date.parse(automation.checked_at) > 180_000) &&
          <p className="mt-3 text-sm text-warning">Die Hintergrundprüfung ist überfällig. Der Zeitlauf wird bei Wiederaufnahme neu geprüft.</p>}
        {automation?.last_verdict && <p className="mt-3 rounded-md bg-muted p-3 text-sm">
          Letzte Bildprüfung: {automation.last_verdict.state === "empty" ? "frei erkannt" : automation.last_verdict.state === "occupied" ? "belegt" : "unklar"} — {automation.last_verdict.reason}
        </p>}
        <p className="mt-2 text-sm">{usesNativeDetection(printer.model)
          ? `Bambu-KI · Spaghetti-Erkennung ${printer.nativeDetection?.enabled === true ? "ein" : printer.nativeDetection?.enabled === false ? "aus" : "nicht bestätigt"}`
          : "Kameraüberwachung"}
          {overview.monitor?.checks[printer.id] && <> · {timestamp(overview.monitor.checks[printer.id].checkedAt)} · {overview.monitor.checks[printer.id].result}</>}
        </p>
        <PrinterHistory printerId={printer.id} storageAvailable={overview.storage.available} onTemplate={async id => { selectTemplate(id); await refresh(); }} />
        <details className="mt-5 border-t border-border pt-4">
        <summary className="cursor-pointer text-sm font-bold">Dauerschleife einrichten / ändern</summary>
        <fieldset disabled={busy} className="mt-4">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_120px]">
          <TemplatePicker printerId={printer.id} model={printer.model} choices={choices} selected={selected}
            disabled={busy} onChange={selectTemplate} />
          <label className="text-sm font-semibold">Druckanzahl
            <input type="number" min={1} max={100} className={field} value={runs} onChange={e => setRuns(Number(e.target.value))} disabled={busy} />
          </label>
        </div>
        {overview.preparedChoicesUnavailable && <p className="mt-2 text-sm text-warning">Der lokale Vorlagenkatalog konnte nicht geladen werden.</p>}
        {selected && !selected.loopSupported && <p className="mt-2 text-sm text-muted-foreground">Diese Datei passt zum Drucker. Die Dauerschleife unterstützt ihr Werkzeug- oder Filamentprofil noch nicht.</p>}
        {!overview.storage.available && <p className="mt-2 text-sm text-muted-foreground">Die Auswahl wird in diesem Browser gemerkt. Zum Speichern der Dauerschleife muss der Automatikspeicher erreichbar sein.</p>}
        <fieldset disabled={!overview.storage.available}>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-semibold">Material<select className={field} value={material.type} onChange={e => setMaterial({ ...material, type: e.target.value })}>
            {MATERIAL_TYPES.map(type => <option key={type}>{type}</option>)}
          </select></label>
          <label className="text-sm font-semibold">Farbe<input type="color" className={`${field} h-11`} value={`#${material.color}`} onChange={e => setMaterial({ ...material, color: e.target.value.slice(1).toUpperCase() })} /></label>
          <label className="text-sm font-semibold">Düse<select className={field} value={material.nozzle} onChange={e => setMaterial({ ...material, nozzle: Number(e.target.value) })}>
            {[0.2, 0.4, 0.6, 0.8].map(n => <option key={n} value={n}>{n.toLocaleString("de-DE")} mm</option>)}
          </select></label>
          <label className="text-sm font-semibold">Zuführung<select className={field} value={material.source} onChange={e => setMaterial({ ...material, source: e.target.value as MaterialRequirement["source"] })}>
            <option value="auto">Automatisch: AMS oder externe Spule</option><option value="ams">Nur AMS</option><option value="external">Nur externe Spule</option>
          </select></label>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">Vorschau: {preview.message}</p>
        {(!automation || automation.mode === "off") && <div className="mt-3"><Button onClick={() => configure("off", true)} disabled={busy}>Materialvorgabe speichern</Button></div>}
        {automation?.mode === "armed" && <p className="mt-2 text-sm text-muted-foreground">Noch freigegeben: {automation.remaining_runs} Drucke. Nach jedem Druck muss das Bett erneut freigeräumt werden.</p>}
        {needsReview && <label className="mt-4 flex items-start gap-2 text-sm">
          <input type="checkbox" checked={acknowledge} onChange={e => setAcknowledge(e.target.checked)} className="mt-1" />
          Ich habe den letzten Start am Drucker geprüft. Es läuft kein Auftrag mehr; die Automatik darf neu eingerichtet werden.
        </label>}
        {!canArm && <p className="mt-4 text-sm text-muted-foreground">Echtbetrieb ist noch gesperrt. Die Verbindung für Kamera und Druckstart muss eingerichtet und auf dem Server freigegeben sein.</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => configure("observe")} disabled={busy || !selected?.loopSupported || (needsReview && !acknowledge)}>Testbetrieb speichern</Button>
          <Button kind="primary" onClick={() => configure("armed")} disabled={busy || !canArm || !selected?.loopSupported || (needsReview && !acknowledge)}>Automatik aktivieren</Button>
          <Button kind="danger-secondary" onClick={() => configure("off")} disabled={busy || !automation || automation.mode === "off"}>Ausschalten</Button>
        </div>
        </fieldset>
        </fieldset>
        </details>
        {message && <p className="mt-3 text-sm" role="status">{message}</p>}
      </div>
    </div>
  </section>;
}

export default function AutomationClient() {
  const [overview, setOverview] = useState<AutomationOverview | null>(null);
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const cameras = useCameraSnapshots();
  const cameraIds = overview?.printers.filter(printer =>
    overview.bridge.connected && overview.bridge.printers.some(p => p.id === printer.id && p.camera),
  ).map(printer => printer.id) ?? [];
  const captures = Object.values(cameras.results);
  const received = captures.filter(result => result.status === "done").length;
  const failed = captures.filter(result => result.status === "failed").length;
  const printersLoaded = Boolean(overview?.printers.length);
  useEffect(() => {
    if (!printersLoaded || !window.location.hash.startsWith("#drucker-")) return;
    try { document.getElementById(decodeURIComponent(window.location.hash.slice(1)))?.scrollIntoView(); }
    catch { /* malformed external link */ }
  }, [printersLoaded]);
  const pending = useRef<Promise<void> | null>(null);
  const refresh = useCallback((): Promise<void> => {
    if (pending.current) return pending.current;
    setRefreshing(true);
    pending.current = (async () => {
      try { setOverview(await api<AutomationOverview>("")); setNow(Date.now()); setError(""); }
      catch (e) { setError(e instanceof Error ? e.message : "Laden fehlgeschlagen."); }
      finally { pending.current = null; setRefreshing(false); }
    })();
    return pending.current;
  }, []);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => { await refresh(); if (!stopped) timer = setTimeout(poll, 30_000); };
    void poll();
    const clock = setInterval(() => setNow(Date.now()), 10_000);
    return () => { stopped = true; clearTimeout(timer); clearInterval(clock); };
  }, [refresh]);
  return <TooltipProvider delayDuration={180}><div className="space-y-4">
    <PageTitle eyebrow="Nur für Admins" title="Drucker & Dauerschleifen" subTitle="Aktuelle Aufträge, gespeicherte Druckserien und der nächste automatische Start im Überblick." />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{overview ? `Zuletzt geladen: ${timestamp(overview.fetchedAt)} · Aktualisierung alle 30 Sekunden` : "Druckerstatus wird abgerufen …"}</p>
      <div className="flex flex-wrap gap-2">
        <Button href="/printers/automation/vorlagen" size="small">Druckvorlagen</Button>
        <Button onClick={refresh} loading={refreshing} size="small">Jetzt aktualisieren</Button>
        <Button kind="primary" size="small" loading={cameras.busy} disabled={!cameraIds.length}
          onClick={() => cameras.capture(cameraIds)}>Alle Kamerabilder abrufen</Button>
      </div>
    </div>
    {captures.length > 0 && <p role="status" className="text-sm">
      Kamerabilder empfangen: {received} von {captures.length}{failed > 0 && ` · ${failed} fehlgeschlagen`}{cameras.busy && " · Abruf läuft …"}
    </p>}
    <details className="rounded-lg bg-muted p-4 text-sm leading-relaxed">
      <summary className="cursor-pointer font-semibold">So funktioniert die Dauerschleife</summary>
      <p className="mt-2">Eine Serie umfasst 1–100 Drucke. Nach jedem Druck wird das Bett freigeräumt; der nächste Druck startet nach 15 Minuten beobachtetem Leerlauf und zwei aktuellen Kameraaufnahmen mit freiem Bett.</p>
      <p className="mt-2">
      Im Testbetrieb werden die Bedingungen geprüft, ohne einen Druck zu starten. Für den Echtbetrieb müssen Material, Druckplatte und Druckvorlage zum ausgewählten Drucker passen. Die Bildprüfung kann sich irren; prüfe ihre Ergebnisse vor der ersten Aktivierung.
      Beim Bildcheck wird das Foto an OpenAI gesendet. „Kamerabild abrufen“ und „Alle Kamerabilder abrufen“ speichern die Fotos ohne Bildcheck.
      </p>
    </details>
    {error && <div role="alert" className="rounded-lg bg-warning-soft p-4"><p>{error}</p>{overview && <p className="mt-2 text-sm">Die angezeigten Daten stammen vom letzten erfolgreichen Abruf.</p>}</div>}
    {!overview && !error && <p role="status">Druckautomatik wird geladen …</p>}
    {overview && <>
      <details className="rounded-lg border border-border px-4 py-2 text-sm">
        <summary className="cursor-pointer font-semibold">Drucküberwachung und Telegram</summary>
        <p className="mt-2">Bei P2S und H2D ruft der Dienst die Warnungen der Bambu-KI etwa jede Minute ab. Bei anderen Modellen prüft OpenAI während des Drucks alle 15 Minuten ein Kamerabild.</p>
        <p>Letzter Durchlauf: {overview.monitor?.lastTick ? timestamp(overview.monitor.lastTick) : "Noch keine Rückmeldung"}.</p>
        <p>{overview.monitor?.telegramConfigured ? "Bei Druckende sendet KongloDigital ein Kamerabild ins Telegram-Thema „3D-Druck Überwachung“." : "Das Telegram-Thema für Druckmeldungen ist noch nicht verbunden."}
          {!!overview.monitor?.pending && ` Ausstehende Bildmeldungen: ${overview.monitor.pending}.`}</p>
      </details>
      {overview.storage.message && <p role="status" className="rounded-lg bg-warning-soft p-4 text-sm">{overview.storage.message}</p>}
      {overview.printerStatus.message && <p role="status" className="rounded-lg bg-warning-soft p-4 text-sm">{overview.printerStatus.message}</p>}
      <p className={`rounded-lg p-4 text-sm ${overview.bridge.connected ? "bg-success-soft" : "bg-warning-soft"}`}>
        {overview.bridge.message}
      </p>
      <div className="grid grid-cols-1 gap-4">
        {overview.printers.map(printer => <PrinterCard key={printer.id} printer={printer} overview={overview}
          automation={overview.automations.find(a => a.printer_id === printer.id)} refresh={refresh} now={now}
          snapshot={cameras.results[printer.id]} camerasBusy={cameras.busy} capture={cameras.capture} />)}
      </div>
      <section><h2 className="text-xl font-bold">Letzte Startversuche</h2>
        {!overview.storage.available ? <p className="mt-3 text-sm text-muted-foreground">Startverlauf nicht abrufbar.</p> : overview.runs.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Noch keine Druckstarts durch die Automatik.</p> :
          <ul className="mt-4 space-y-3">{overview.runs.map(run => <li key={run.id} className="knglmrt-border rounded-lg bg-card p-4 text-sm">
            <p className="font-bold">{overview.printers.find(p => p.id === run.printer_id)?.name ?? "Drucker"} · {runLabels[run.state]}</p>
            <p>{overview.templates.find(t => t.id === run.template_id)?.name ?? "Vorlage nicht mehr verfügbar"}</p>
            <p>{run.message}</p><time className="text-muted-foreground">{timestamp(run.created_at)}</time>
          </li>)}</ul>}
      </section>
    </>}
  </div></TooltipProvider>;
}
