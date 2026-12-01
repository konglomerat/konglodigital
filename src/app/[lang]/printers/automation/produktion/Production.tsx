"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import Button from "@/components/knglmrt/Button";
import { displayJobName } from "@/lib/printer-automation/presentation";
import type { PartQuantity } from "@/lib/printer-automation/production-parts";
import { automationApi } from "../api";
import JobPreview from "../JobPreview";

type Result = "pending" | "good" | "failed";
type Row = {
  id: string;
  printer_id: string;
  template_id: string | null;
  title: string;
  outcome: Result;
  machine_failed: boolean;
  reviewed_at: string | null;
  finished_at: string;
  time_is_start: boolean;
  items: PartQuantity[];
};
type Report = {
  rows: Row[];
  printers: Record<string, string>;
  counts: number[];
  stock: { part: string; quantity: number; prints: number }[];
};
const filters = [
  ["pending", "Offen"],
  ["good", "Gelungen"],
  ["failed", "Fehlgeschlagen"],
] as const;
const field = "rounded border border-border bg-background px-2 py-1.5";

function Review({ row, onSaved }: { row: Row; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [parts, setParts] = useState<PartQuantity[]>([]);
  const [message, setMessage] = useState("");
  const inspect = async () => {
    setBusy(true);
    setMessage("");
    try {
      if (row.items.length) setParts(row.items);
      else {
        const result = await automationApi<{ parts: PartQuantity[]; name: string }>(
          "/production?id=" + row.id,
        );
        setParts(result.parts.length ? result.parts : [{ name: result.name, quantity: 0 }]);
        if (!result.parts.length)
          setMessage("Keine Stückliste in der Druckdatei verfügbar. Bitte Teile zählen.");
      }
      setEditing(true);
    } catch {
      setMessage("Stückliste konnte nicht geladen werden. Bitte erneut versuchen.");
    } finally {
      setBusy(false);
    }
  };
  const submit = async (outcome: Result) => {
    setBusy(true);
    setMessage("");
    try {
      await automationApi("/production", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, outcome, items: parts, revision: row.reviewed_at }),
      });
      setEditing(false);
      onSaved();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Speichern fehlgeschlagen.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2">
      {editing && (
        <fieldset disabled={busy} className="mb-2 space-y-2">
          {parts.map((p, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <label className="text-sm">
                Bauteil
                <input
                  className={field + " block w-56 max-w-full"}
                  value={p.name}
                  onChange={(e) =>
                    setParts(parts.map((v, j) => (j === i ? { ...v, name: e.target.value } : v)))
                  }
                />
              </label>
              <label className="text-sm">
                Gute Stücke
                <input
                  type="number"
                  min="1"
                  max="100000"
                  className={field + " block w-24"}
                  value={p.quantity || ""}
                  onChange={(e) =>
                    setParts(parts.map((v, j) => (j === i ? { ...v, quantity: Number(e.target.value) } : v)))
                  }
                />
              </label>
              {parts.length > 1 && (
                <Button size="chip" kind="quiet" onClick={() => setParts(parts.filter((_, j) => i !== j))}>
                  Entfernen
                </Button>
              )}
            </div>
          ))}
          <Button size="chip" kind="quiet" onClick={() => setParts([...parts, { name: "", quantity: 0 }])}>
            Bauteil ergänzen
          </Button>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-2">
        {editing ? (
          <>
            <Button
              kind="primary"
              size="small"
              disabled={
                busy || parts.some((p) => !p.name.trim() || !Number.isInteger(p.quantity) || p.quantity < 1)
              }
              onClick={() => submit("good")}
            >
              Bestand buchen
            </Button>
            <Button size="small" kind="quiet" disabled={busy} onClick={() => setEditing(false)}>
              Zurück
            </Button>
          </>
        ) : (
          <Button size="small" disabled={busy} onClick={inspect}>
            {row.outcome === "pending" ? "Gelungen · Stückzahl prüfen" : "Bewertung ändern"}
          </Button>
        )}
        {(row.outcome === "pending" || (editing && row.outcome === "good")) && (
          <Button size="small" kind="danger-secondary" disabled={busy} onClick={() => submit("failed")}>
            Fehlgeschlagen
          </Button>
        )}
      </div>
      {message && (
        <p role="status" className="mt-1 text-sm">
          {message}
        </p>
      )}
    </div>
  );
}

export default function Production() {
  const [filter, setFilter] = useState<Result>("pending");
  const [page, setPage] = useState(0);
  const [version, setVersion] = useState(0);
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setData(null);
    automationApi<Report>(`/production?filter=${filter}&page=${page}`, { signal: controller.signal })
      .then((report) => {
        if (!controller.signal.aborted) setData(report);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError("Druckbilanz konnte nicht geladen werden.");
      });
    return () => controller.abort();
  }, [filter, page, version]);
  const refresh = () => setVersion((v) => v + 1);
  const total = data?.counts[filters.findIndex(([key]) => key === filter)] ?? 0;
  return (
    <main className="space-y-5">
      <Link href="/printers/automation" className="font-semibold text-primary">
        ← Druckautomatik
      </Link>
      <h1 className="text-3xl font-bold">Druckbilanz &amp; Bestand</h1>
      <section>
        <h2 className="text-xl font-bold">Produzierte Teile</h2>
        {data &&
          (data.stock.length ? (
            <table className="mt-2 w-full text-left">
              <thead>
                <tr>
                  <th>Bauteil</th>
                  <th>Stück</th>
                  <th>Drucke</th>
                </tr>
              </thead>
              <tbody>
                {data.stock.map((s) => (
                  <tr key={s.part} className="border-t border-border">
                    <td className="py-2">{s.part}</td>
                    <td className="font-bold">{s.quantity}</td>
                    <td>{s.prints}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm">Sobald du gute Teile bestätigst, erscheint hier ihre Stückzahl.</p>
          ))}
      </section>
      <section>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-bold">Druckergebnisse</h2>
          <Button size="chip" onClick={refresh}>
            Aktualisieren
          </Button>
        </div>
        <div className="my-3 flex flex-wrap gap-2">
          {filters.map(([key, label], i) => (
            <button
              key={key}
              aria-pressed={key === filter}
              className="rounded border border-border px-3 py-2 font-semibold aria-pressed:bg-foreground aria-pressed:text-background"
              onClick={() => {
                setFilter(key);
                setPage(0);
              }}
            >
              {label} {data?.counts[i] ?? ""}
            </button>
          ))}
        </div>
        {error && <p role="alert">{error}</p>}
        {!data && !error && <p role="status">Lädt …</p>}
        {data && !data.rows.length && <p>Keine Drucke in dieser Auswahl.</p>}
        <ul className="space-y-2">
          {data?.rows.map((r) => (
            <li key={r.id} className="rounded border border-border p-3">
              <div className="flex items-center gap-3">
                {r.template_id && (
                  <JobPreview
                    url={"/api/admin/printer-automation/templates?id=" + r.template_id}
                    title={r.title}
                  />
                )}
                <div>
                  <strong>{displayJobName(r.title)}</strong>
                  <p className="text-sm text-muted-foreground">
                    {data.printers[r.printer_id] ?? "Drucker"} · {r.time_is_start ? "Gestartet" : "Beendet"}{" "}
                    {new Date(r.finished_at).toLocaleString("de-DE")}
                  </p>
                </div>
              </div>
              {r.outcome === "good" && (
                <p className="mt-2 text-sm">{r.items.map((p) => p.quantity + " × " + p.name).join(" · ")}</p>
              )}
              {r.machine_failed ? (
                <p className="mt-2 text-sm">Vom Drucker als abgebrochen oder fehlgeschlagen gemeldet.</p>
              ) : (
                <Review row={r} onSaved={refresh} />
              )}
            </li>
          ))}
        </ul>
        {total > 20 && (
          <div className="mt-3 flex gap-2">
            <Button size="chip" disabled={page === 0} onClick={() => setPage(page - 1)}>
              Zurück
            </Button>
            <Button size="chip" disabled={(page + 1) * 20 >= total} onClick={() => setPage(page + 1)}>
              Weitere Drucke
            </Button>
          </div>
        )}
      </section>
    </main>
  );
}
