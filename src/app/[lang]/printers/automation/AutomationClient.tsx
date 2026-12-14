"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Button from "@/components/knglmrt/Button";
import PageTitle from "../../components/PageTitle";
import type { Automation, AutomationOverview, TemplateChoice } from "@/lib/printer-automation/types";
import { currentPrint, displayJobName, loopPhase, printerStatusLabels, printerStatusStyles } from "@/lib/printer-automation/presentation";
import { automationApi as api } from "./api";
import { normalizePrinterModel } from "@/lib/printer-automation/decision";
import { usesNativeDetection } from "@/lib/printer-automation/native-detection";
import TemplatePicker from "./TemplatePicker";
import { TooltipProvider } from "../../components/ui/tooltip";
import JobPreview from "./JobPreview";
import LastPhoto from "./LastPhoto";
import { useCameraSnapshots, type CaptureState } from "./useCameraSnapshots";
import PrintControls from "./PrintControls";
import PrinterHistory from "./PrinterHistory";

import { DEFAULT_MATERIAL, MATERIAL_TYPES, selectMaterial, type MaterialRequirement } from "@/lib/printer-automation/material";

const field = "mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-foreground";
const timestamp = (value: string | null) => value ? new Date(value).toLocaleString("de-DE") : "Noch keine Prüfung";
const runLabels = { dispatching: "Start reserviert", accepted: "Start übermittelt", printing: "Druck läuft", completed: "Abgeschlossen", rejected: "Abgelehnt", unknown: "Ergebnis unklar" };

function PrinterCard({ printer, automation, overview, refresh, now, snapshot, camerasBusy, capture }: {
  printer: AutomationOverview["printers"][number]; automation?: Automation;
  overview: AutomationOverview; refresh: () => Promise<void>; now: number;
  snapshot?: CaptureState; camerasBusy: boolean; capture: (ids: string[]) => Promise<void>;
}) {
  const model = normalizePrinterModel(printer.model);
  const templates = overview.templates.filter(t => model && normalizePrinterModel(t.model) === model);
  const draftKey = `printer-automation:template:${printer.id}`;
  const [draft, setDraft] = useState<string | null>(() => {
    try { return window.localStorage.getItem(draftKey); } catch { return null; }
  });
  const distinct = new Map<string, typeof templates[number]>();
  for (const template of templates) {
    const key = JSON.stringify([template.sha256, template.plate, template.name]);
    const current = distinct.get(key);
    if (!current || template.id === draft || (current.id !== draft && template.id === automation?.template_id)) distinct.set(key, template);
  }
  const choices: TemplateChoice[] = [
    ...overview.preparedChoices.filter(t => model && normalizePrinterModel(t.model) === model),
    ...Array.from(distinct.values()).map(t => ({ id: t.id, model: t.model, name: t.name, plate: t.plate, loopSupported: true,
      image: `/api/admin/printer-automation/templates?id=${encodeURIComponent(t.id)}` })),
  ];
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
  const run = overview.runs.find(r => r.printer_id === printer.id && printer.jobName?.includes(r.id));
  const activeTemplate = run && overview.templates.find(t => t.id === run.template_id);
  const title = activeTemplate?.name || displayJobName(printer.jobName);
  const platePreview = (id: string) => `/api/admin/printer-automation/templates?id=${encodeURIComponent(id)}`;
  const activeImage = printer.jobImageUrl || (activeTemplate ? platePreview(activeTemplate.id) : undefined);
  const incident = overview.monitor?.checks[printer.id];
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
        note += " Bitte das Ergebnis des letzten Startversuchs prüfen und die Serie unter „Serie einrichten“ erneut freigeben.";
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
      <div><h2 className="text-xl font-bold">{printer.name}</h2></div>
      <span className={`rounded-full px-3 py-1 text-sm font-bold ${printerStatusStyles[activity.stale && printer.status !== "offline" ? "unknown" : printer.status]}`}>
        {activity.stale ? "Zuletzt: " : ""}{printerStatusLabels[printer.status]}
      </span>
    </div>
    <div className="mt-3 grid items-start gap-3 md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
      <LastPhoto printerId={printer.id} name={printer.name} refreshedAt={overview.fetchedAt} canCapture={overview.bridge.connected && Boolean(capability?.camera)} now={now}
        snapshot={snapshot} camerasBusy={camerasBusy} onSnapshot={() => capture([printer.id])} />
      <div className="min-w-0">
        <div className="flex items-start gap-3 rounded-md border border-border p-3">
          {(activity.active || printer.jobName || printer.jobImageUrl) && <JobPreview url={activeImage} title={title || "Aktueller Auftrag"} large />}
          <div className="min-w-0 flex-1">
            <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{activity.stale ? "Zuletzt gemeldeter Auftrag" : printer.status === "error" ? "Auftrag mit Fehlermeldung" : "Aktueller Druck"}</h3>
            <p className="mt-1 break-words text-xl font-bold">{title || (activity.active ? "Druckauftrag" : printer.status === "idle" ? "Kein Druck aktiv" : "Kein laufender Auftrag bestätigt")}</p>
            {activity.active && <>
              <div className="mt-2 flex flex-wrap justify-between gap-2 text-sm"><strong>{activity.progress} %</strong>
                {printer.remainingMinutes !== undefined && <span>noch {printer.remainingMinutes >= 60 ? `${Math.floor(printer.remainingMinutes / 60)} Std. ` : ""}{printer.remainingMinutes % 60} Min.</span>}
              </div>
              <progress aria-label="Druckfortschritt" value={activity.progress} max={100} className="h-2 w-full accent-primary" />
            </>}
            {printer.statusDetail && <p className="mt-2 text-sm text-destructive">{printer.statusDetail}</p>}
            {(Boolean(printer.nativeDetection?.findings.length) || (incident?.incident && incident.job === (printer.jobId || printer.jobName))) &&
              <p className="mt-2 text-sm font-bold text-destructive" role="alert">{printer.nativeDetection?.findings.join(" · ") || incident?.result}</p>}
          </div>
        </div>
        <PrintControls title={title} printer={printer} enabled={overview.liveEnabled && !!capability?.canControl && !activity.stale} refresh={refresh} />
        {printer.status === "error" && <Button size="chip" loading={checking} disabled={busy} onClick={recheck}>
          {pendingError ? "Fehler quittieren & prüfen" : "Erneut prüfen"}
        </Button>}
        {checkMessage && <p role="status" className="text-sm">{checkMessage}</p>}
        <div className="mt-3 rounded-md bg-muted px-3 py-2">
          <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-bold">Druckserie</h3>
            <span className="text-sm">{loopPhase(automation, overview.storage.available)}</span>
          </div>
          {savedTemplate && automation?.mode !== "off" && !activity.fromLoop && <div className="mt-2 flex items-center gap-2">
            <JobPreview url={platePreview(savedTemplate.id)} title={savedTemplate.name} />
            <strong>{savedTemplate.name}</strong>
          </div>}
          {automation?.mode === "armed" && <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold">{automation.endless ? "Endlos" : automation.remaining_runs === 1 ? "1 Start offen" : `${automation.remaining_runs} Starts offen`}</p>
            {automation.remaining_runs > 0 && automation.phase !== "blocked" && <Button size="small" disabled={busy}
              onClick={() => setSeriesPaused(!automation.series_paused)}>{automation.series_paused ? "Serie fortsetzen" : "Serie pausieren"}</Button>}
          </div>}
          {automation?.mode === "armed" && automation.series_paused && <p className="mt-1 text-sm">Weitere Starts pausieren. Ein laufender Druck läuft zu Ende.</p>}
          {automation?.mode === "off" && activity.fromLoop && <p className="mt-2 text-sm">Der laufende Druck wird beendet. Weitere Wiederholungen sind ausgeschaltet.</p>}
          {automation?.mode === "armed" && automation.phase === "watching" && !automation.series_paused && automation.last_message &&
            <p className="mt-1 text-sm">{automation.last_verdict && automation.last_message === automation.last_verdict.reason
              ? automation.last_verdict.state === "occupied" ? "Bitte Druckplatte abräumen." : automation.last_verdict.state === "uncertain" ? "Wartet auf ein eindeutiges Kamerabild." : "Druckplatte wird geprüft."
              : automation.last_message}</p>}
          {automation?.phase === "blocked" && <p className="text-sm text-warning">Letzten Start prüfen.</p>}
        </div>
        {automation && automation.mode !== "off" && !automation.series_paused && (!automation.checked_at || now - Date.parse(automation.checked_at) > 180_000) &&
          <p className="mt-3 text-sm text-warning">Die Hintergrundprüfung ist überfällig. Der Zeitlauf wird bei Wiederaufnahme neu geprüft.</p>}
        {automation?.mode === "armed" && !match.ready && !activity.active && <p className="mt-2 text-sm text-warning">{match.message}</p>}
        <details className="mt-2 border-b border-border py-2 text-sm">
          <summary className="cursor-pointer font-semibold">Druckdetails</summary>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            <dt>Materialvorgabe</dt><dd>{savedMaterial.type} · #{savedMaterial.color} · {savedMaterial.nozzle.toLocaleString("de-DE")} mm</dd>
            <dt>Zuführung</dt><dd>{match.message}</dd>
            {savedTemplate && <><dt>Vorlage</dt><dd className="break-all">{savedTemplate.file_name} · Platte {savedTemplate.plate}</dd></>}
            {printer.jobName && <><dt>Auftragsname</dt><dd className="break-all">{printer.jobName}</dd></>}
            {!!printer.totalLayers && <><dt>Schicht</dt><dd>{printer.currentLayer ?? "–"} / {printer.totalLayers}</dd></>}
            <dt>Status zuletzt</dt><dd>{timestamp(printer.statusObservedAt ?? null)}</dd>
            <dt>Überwachung</dt><dd>{usesNativeDetection(printer.model) ? "Bambu-KI" : "Kamera"} · {incident?.result || "Keine Meldung"}</dd>
          </dl>
          {automation?.last_message && <p className="mt-2">{automation.last_message}</p>}
          {automation?.last_verdict && automation.last_message !== automation.last_verdict.reason && <p className="mt-2">{automation.last_verdict.reason}</p>}
          {printer.status !== "error" && <Button size="chip" kind="quiet" loading={checking} onClick={recheck}>Drucker erneut prüfen</Button>}
        </details>
        <PrinterHistory printerId={printer.id} storageAvailable={overview.storage.available} onTemplate={async id => { selectTemplate(id); await refresh(); }} />
        <details className="mt-5 border-t border-border pt-4">
        <summary className="cursor-pointer text-sm font-bold">Serie einrichten</summary>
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
        {automation?.mode === "armed" && <p className="mt-2 text-sm text-muted-foreground">{automation.endless ? "Endlos freigegeben." : `Noch freigegeben: ${automation.remaining_runs} Drucke.`} Nach jedem Druck muss das Bett erneut freigeräumt werden.</p>}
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
  const { capture } = cameras;
  const opened = useRef(false);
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
      try {
        const data = await api<AutomationOverview>("");
        setOverview(data); setNow(Date.now()); setError("");
        if (!opened.current && data.bridge.connected && data.printerStatus.available) {
          opened.current = true;
          const online = new Set(data.printers.filter(p => p.status !== "offline").map(p => p.id));
          const ids = data.bridge.printers.filter(p => p.camera && online.has(p.id)).map(p => p.id);
          void capture(ids, "refresh-on-open");
        }
      }
      catch (e) { setError(e instanceof Error ? e.message : "Laden fehlgeschlagen."); }
      finally { pending.current = null; setRefreshing(false); }
    })();
    return pending.current;
  }, [capture]);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => { await refresh(); if (!stopped) timer = setTimeout(poll, 30_000); };
    void poll();
    const clock = setInterval(() => setNow(Date.now()), 10_000);
    return () => { stopped = true; clearTimeout(timer); clearInterval(clock); };
  }, [refresh]);
  return <TooltipProvider delayDuration={180}><div className="space-y-4">
    <PageTitle title="Druckautomatik" />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-muted-foreground">{overview ? `${overview.printers.filter(p => p.status === "printing").length} von ${overview.printers.length} Druckern drucken` : "Druckerstatus wird abgerufen …"}</p>
      <div className="flex flex-wrap gap-2">
        <Button href="/printers/automation/produktion" size="small">Druckbilanz &amp; Bestand</Button>
        <Button href="/printers/automation/vorlagen" size="small">Druckvorlagen</Button>
        <Button onClick={refresh} loading={refreshing} size="small">Aktualisieren</Button>
        <Button kind="primary" size="small" loading={cameras.busy} disabled={!cameraIds.length}
          onClick={() => cameras.capture(cameraIds)}>Alle Kamerabilder abrufen</Button>
      </div>
    </div>
    {captures.length > 0 && <p role="status" className="text-sm">
      Kamerabilder empfangen: {received} von {captures.length}{failed > 0 && ` · ${failed} fehlgeschlagen`}{cameras.busy && " · Abruf läuft …"}
    </p>}
    {error && <div role="alert" className="rounded-lg bg-warning-soft p-4"><p>{error}</p>{overview && <p className="mt-2 text-sm">Die angezeigten Daten stammen vom letzten erfolgreichen Abruf.</p>}</div>}
    {!overview && !error && <p role="status">Druckautomatik wird geladen …</p>}
    {overview && <>
      {overview.storage.message && <p role="status" className="rounded-lg bg-warning-soft p-4 text-sm">{overview.storage.message}</p>}
      {overview.printerStatus.message && <p role="status" className="rounded-lg bg-warning-soft p-4 text-sm">{overview.printerStatus.message}</p>}
      {!overview.bridge.connected && <p role="alert" className="rounded-lg bg-warning-soft p-3">{overview.bridge.message}</p>}
      <div className="grid grid-cols-1 gap-4">
        {overview.printers.map(printer => <PrinterCard key={printer.id} printer={printer} overview={overview}
          automation={overview.automations.find(a => a.printer_id === printer.id)} refresh={refresh} now={now}
          snapshot={cameras.results[printer.id]} camerasBusy={cameras.busy} capture={cameras.capture} />)}
      </div>
      <details><summary className="cursor-pointer font-bold">Letzte Startversuche</summary>
        {!overview.storage.available ? <p className="mt-3 text-sm text-muted-foreground">Startverlauf nicht abrufbar.</p> : overview.runs.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">Noch keine Druckstarts durch die Automatik.</p> :
          <ul className="mt-4 space-y-3">{overview.runs.map(run => <li key={run.id} className="knglmrt-border rounded-lg bg-card p-4 text-sm">
            <p className="font-bold">{overview.printers.find(p => p.id === run.printer_id)?.name ?? "Drucker"} · {runLabels[run.state]}</p>
            <p>{overview.templates.find(t => t.id === run.template_id)?.name ?? "Vorlage nicht mehr verfügbar"}</p>
            <p>{run.message}</p><time className="text-muted-foreground">{timestamp(run.created_at)}</time>
          </li>)}</ul>}
      </details>
      <details className="rounded-lg border border-border px-4 py-2 text-sm">
        <summary className="cursor-pointer font-semibold">Drucküberwachung und Telegram</summary>
        <p className="mt-2">Bei P2S und H2D ruft der Dienst die Warnungen der Bambu-KI etwa jede Minute ab. Bei anderen Modellen prüft OpenAI während des Drucks alle 15 Minuten ein Kamerabild.</p>
        <p>Letzter Durchlauf: {overview.monitor?.lastTick ? timestamp(overview.monitor.lastTick) : "Noch keine Rückmeldung"}.</p>
        <p>{overview.monitor?.telegramConfigured ? "Bei Druckende sendet KongloDigital ein Kamerabild ins Telegram-Thema „3D-Druck Überwachung“." : "Das Telegram-Thema für Druckmeldungen ist noch nicht verbunden."}
          {!!overview.monitor?.pending && ` Ausstehende Bildmeldungen: ${overview.monitor.pending}.`}</p>
      </details>
    <details className="rounded-lg bg-muted p-4 text-sm leading-relaxed">
      <summary className="cursor-pointer font-semibold">So funktioniert die Dauerschleife</summary>
      <p className="mt-2">Hier lassen sich 1–100 Drucke freigeben. Das Tablet unterstützt auch Endlosserien. Nach jedem Druck wird das Bett freigeräumt; der nächste Druck startet nach 15 Minuten beobachtetem Leerlauf und zwei aktuellen Kameraaufnahmen mit freiem Bett.</p>
      <p className="mt-2">
      Im Testbetrieb werden die Bedingungen geprüft, ohne einen Druck zu starten. Für den Echtbetrieb müssen Material, Druckplatte und Druckvorlage zum ausgewählten Drucker passen. Die Bildprüfung kann sich irren; prüfe ihre Ergebnisse vor der ersten Aktivierung.
      Beim Bildcheck wird das Foto an OpenAI gesendet. „Kamerabild abrufen“ und „Alle Kamerabilder abrufen“ speichern die Fotos ohne Bildcheck.
      </p>
    </details>
    </>}
  </div></TooltipProvider>;
}
