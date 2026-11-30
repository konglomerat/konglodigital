"use client";
import { useRef, useState } from "react";
import Button from "@/components/knglmrt/Button";
import type { AutomationOverview } from "@/lib/printer-automation/types";
import { automationApi } from "./api";

type Action = "pause" | "resume" | "stop";

export default function PrintControls({ printer, enabled, refresh, title }: {
  printer: AutomationOverview["printers"][number]; enabled: boolean; title?: string; refresh: () => Promise<void>;
}) {
  const [pending, setPending] = useState<Action | null>(null);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const paused = ["PAUSE", "PAUSED"].includes(printer.rawStatus ?? "");
  async function send(action: Action) {
    if (lock.current || !enabled || !printer.controlJobKey) return;
    if (action === "stop" && !window.confirm(`„${title || printer.jobName || "Aktueller Druck"}“ auf ${printer.name} endgültig abbrechen?`)) return;
    lock.current = true;
    setPending(action);
    setMessage("");
    try {
      const result = await automationApi<{ message: string }>("/control", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ printerId: printer.id, jobKey: printer.controlJobKey, action }) });
      setMessage(result.message);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Rückmeldung fehlt. Bitte den Druckerstatus prüfen."); }
    finally { try { await refresh(); } finally { lock.current = false; setPending(null); } }
  }
  return <>
    {printer.controlJobKey && <div className="mt-3 flex flex-wrap gap-2">
      <Button size="small" disabled={!enabled || !!pending || (paused && printer.status === "error")} loading={pending === "resume" || pending === "pause"}
        onClick={() => send(paused ? "resume" : "pause")}>{paused ? "Druck fortsetzen" : "Druck pausieren"}</Button>
      <Button size="small" kind="danger-secondary" disabled={!enabled || !!pending} loading={pending === "stop"}
        onClick={() => send("stop")}>Druck abbrechen</Button>
    </div>}
    {message && <p role="status" className="mt-2 text-sm">{message}</p>}
  </>;
}
