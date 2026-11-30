"use client";
/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState } from "react";
import InfoTip from "./InfoTip";
import Button from "@/components/knglmrt/Button";
import type { PhotoBedCheck, PrinterPhotoView } from "@/lib/printer-automation/types";
import { photoBedStatus } from "@/lib/printer-automation/photo-presentation";
import { automationApi } from "./api";

import type { CaptureState } from "./useCameraSnapshots";

const resultLabels = { empty: "Frei erkannt", occupied: "Belegt", uncertain: "Unklar" };
const resultStyles = {
  empty: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  occupied: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  uncertain: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
};
const warningText = "text-amber-800 dark:text-amber-200";
export default function LastPhoto({ printerId, name, refreshedAt, canCapture, now, snapshot, camerasBusy, onSnapshot }: {
  printerId: string; name: string; refreshedAt: string; canCapture: boolean; now: number;
  snapshot?: CaptureState; camerasBusy: boolean; onSnapshot: () => Promise<void>;
}) {
  const [photo, setPhoto] = useState<PrinterPhotoView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [imageFailed, setImageFailed] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState("");
  const attempted = useRef("");
  const pending = useRef(false);
  const requestVersion = useRef(0);
  const capturedAt = snapshot?.status === "done" ? snapshot.capturedAt : undefined;
  const checkPhoto = useCallback(async (target: PrinterPhotoView) => {
    if (pending.current) return;
    pending.current = true;
    attempted.current = `${target.sha256}:${target.capturedAt}`;
    setChecking(true); setCheckError("");
    try {
      const { check } = await automationApi<{ check: PhotoBedCheck }>(`/photo/check?printerId=${encodeURIComponent(printerId)}&hash=${target.sha256}`, { method: "POST" });
      setPhoto(current => current?.sha256 === check.imageHash && current.capturedAt === check.capturedAt ? { ...current, check } : current);
    } catch (failure) { setCheckError(failure instanceof Error ? failure.message : "Bildprüfung fehlgeschlagen."); }
    finally { pending.current = false; setChecking(false); }
  }, [printerId]);
  useEffect(() => {
    const controller = new AbortController();
    const version = ++requestVersion.current;
    void automationApi<{ photo: PrinterPhotoView | null }>(`/photo?printerId=${encodeURIComponent(printerId)}`, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted && version === requestVersion.current) {
        setPhoto(current => data.photo && current?.sha256 === data.photo.sha256 && current.capturedAt === data.photo.capturedAt
          ? { ...data.photo, check: data.photo.check ?? current.check } : data.photo);
        setError(""); setImageFailed(false); setLoaded(true);
      } })
      .catch(() => { if (!controller.signal.aborted) { setError("Letztes Kamerafoto konnte nicht geladen werden."); setLoaded(true); } });
    return () => controller.abort();
  }, [printerId, refreshedAt, capturedAt]);
  useEffect(() => {
    if (photo && photo.source !== "manual-snapshot" && !photo.check && !checking && attempted.current !== `${photo.sha256}:${photo.capturedAt}`) void checkPhoto(photo);
  }, [photo, checking, checkPhoto]);
  const capture = async () => {
    if (pending.current) return;
    pending.current = true; requestVersion.current++;
    setChecking(true); setCheckError("");
    try {
      const data = await automationApi<{ photo: PrinterPhotoView | null }>(`/camera?printerId=${encodeURIComponent(printerId)}`, { method: "POST" });
      requestVersion.current++;
      setPhoto(data.photo); setImageFailed(false); setError("");
    } catch (failure) { setCheckError(failure instanceof Error ? failure.message : "Kameraprüfung fehlgeschlagen."); }
    finally { pending.current = false; setChecking(false); }
  };
  const status = photoBedStatus(photo, now);
  const state = error || imageFailed ? "uncertain" : status.current ?? "uncertain";
  return <figure className="min-w-0 overflow-hidden rounded-md border border-border">
    <div className="flex flex-wrap items-center justify-between gap-1 bg-muted px-3 py-1.5">
      <div className="flex items-center gap-1">
        <h3 className="font-bold">Druckbettkamera</h3>
        <InfoTip label="Hinweise zur Druckbettkamera">Vor der Aufnahme wird die Druckerbeleuchtung eingeschaltet. Der OpenAI-Bildcheck bewertet das Druckbett auf dem Foto. Nach 60 Sekunden gilt die Aufnahme als veraltet.
          {photo?.check && <> Geprüft am {new Date(photo.check.checkedAt).toLocaleString("de-DE")} mit {photo.check.model}.</>}
        </InfoTip>
      </div>
      <Button size="chip" disabled={!canCapture || camerasBusy || checking} loading={snapshot?.status === "loading"}
        onClick={onSnapshot}>Kamerabild abrufen</Button>
    </div>
    {!canCapture && <p className="px-3 py-1 text-xs text-muted-foreground">Keine Kamera verbunden.</p>}
    {snapshot?.status === "queued" && <p className="px-4 py-2 text-sm" role="status">Aufnahme vorgemerkt …</p>}
    {snapshot?.status === "failed" && <p className="px-4 py-2 text-sm text-destructive" role="alert">{snapshot.message}</p>}
    {photo && !imageFailed ? <a className="block" href={photo.url} target="_blank" rel="noreferrer" aria-label={`Letztes Kamerafoto von ${name} vergrößern`}>
      <img src={photo.url} alt={`Gespeichertes Kamerafoto von ${name}`} onError={() => setImageFailed(true)} className="block h-auto w-full" />
    </a> : <p className="flex aspect-video max-h-64 items-center justify-center bg-muted p-5 text-center text-sm text-muted-foreground">
      {imageFailed ? "Das gespeicherte Bild ist momentan nicht verfügbar." : !loaded ? "Kamerafoto wird geladen …" : error || "Noch kein Kamerafoto gespeichert."}
    </p>}
    <div className="flex flex-wrap items-center gap-2 px-3 py-2" aria-live="polite">
      <span className={`rounded-full px-2 py-1 text-xs font-bold ${resultStyles[state]}`}>
        {state === "uncertain" ? "Aktuell unklar" : resultLabels[state]}
      </span>
      {photo && !status.fresh && <span className={`text-xs ${warningText}`}>Foto veraltet</span>}
      <div className="flex flex-wrap gap-1 sm:ml-auto">
        <Button size="chip" kind="quiet" onClick={() => photo && void checkPhoto(photo)} disabled={!photo || checking || Boolean(photo.check)}>
          {checking ? "Prüfung läuft …" : photo?.check ? "Foto ausgewertet" : "Mit OpenAI prüfen"}
        </Button>
        <Button size="chip" kind="quiet" onClick={capture} disabled={checking || camerasBusy || !canCapture}>Neues Foto &amp; prüfen</Button>
      </div>
    </div>
    {status.result && photo?.check && <p className="px-3 pb-2 text-sm">
      <strong>Auf dem Foto: {resultLabels[status.result]}.</strong> {photo.check.verdict.reason}
    </p>}
    {(checkError || (photo && error)) && <p className="px-3 pb-2 text-sm text-destructive" role="alert">{checkError || error}</p>}
  </figure>;
}
