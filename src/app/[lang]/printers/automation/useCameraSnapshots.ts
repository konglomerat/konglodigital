"use client";

import { useCallback, useRef, useState } from "react";
import type { PrinterPhotoView } from "@/lib/printer-automation/types";
import { automationApi } from "./api";

export type CaptureState =
  | { status: "queued" | "loading" }
  | { status: "failed"; message: string }
  | { status: "done"; capturedAt: string };

export function useCameraSnapshots() {
  const [results, setResults] = useState<Record<string, CaptureState>>({});
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const capture = useCallback(async (ids: string[], mode: "snapshot" | "refresh-on-open" = "snapshot") => {
    if (running.current || !ids.length) return;
    running.current = true;
    setBusy(true);
    const queue = [...new Set(ids)];
    setResults(Object.fromEntries(queue.map(id => [id, { status: "queued" }])));
    function update(id: string, result: CaptureState) {
      setResults(current => ({ ...current, [id]: result }));
    }
    async function nextCamera() {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        update(id, { status: "loading" });
        try {
          const { photo } = await automationApi<{ photo: PrinterPhotoView }>(
            `/camera?mode=${mode}&printerId=${encodeURIComponent(id)}`, { method: "POST" },
          );
          update(id, { status: "done", capturedAt: photo.capturedAt });
        } catch (error) {
          update(id, { status: "failed", message: error instanceof Error ? error.message : "Kamerabild konnte nicht geladen werden." });
        }
      }
    }
    try {
      // Leave capacity on the camera service for the automation worker.
      await Promise.all([nextCamera(), nextCamera()]);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);

  return { capture, results, busy };
}
