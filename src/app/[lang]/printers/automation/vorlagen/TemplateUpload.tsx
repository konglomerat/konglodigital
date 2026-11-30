"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Button from "@/components/knglmrt/Button";
import { automationApi as api } from "../api";

const field = "mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-foreground";

export default function TemplateUpload({ printers, unavailable }: {
  printers: { id: string; name: string; model: string }[];
  unavailable: string | null;
}) {
  const router = useRouter();
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  const upload = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get("file");
    if (!(file instanceof File) || !file.size) return;
    if (file.size > 50 * 1024 * 1024) { setUploadMessage("Die Datei darf höchstens 50 MB groß sein."); return; }
    setUploading(true); setUploadMessage("");
    try {
      const params = new URLSearchParams({ name: String(data.get("name")), printerId: String(data.get("printerId")),
        fileName: file.name, plate: String(data.get("plate")), useAms: "false", amsMapping: "" });
      await api(`/templates?${params}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file });
      form.reset();
      router.refresh();
      setUploadMessage("Druckvorlage gespeichert. Du kannst sie jetzt beim Drucker auswählen.");
    } catch (e) { setUploadMessage(e instanceof Error ? e.message : "Upload fehlgeschlagen."); }
    finally { setUploading(false); }
  };
  return <details className="knglmrt-border rounded-lg bg-card p-4">
    <summary className="cursor-pointer font-bold">Druckvorlage hinterlegen</summary>
    <p className="mt-2 text-sm text-muted-foreground">Die in Bambu Studio für den gewünschten Drucker geslicte .gcode.3mf-Datei hochladen (max. 50 MB).</p>
    {unavailable && <p role="status" className="mt-2 text-sm text-warning">{unavailable}</p>}
    <form onSubmit={upload}><fieldset disabled={uploading || Boolean(unavailable)} className="mt-5 grid gap-4 sm:grid-cols-2">
      <label className="text-sm font-semibold">Name<input name="name" required maxLength={120} className={field} /></label>
      <label className="text-sm font-semibold">Drucker<select name="printerId" required className={field}>
        {printers.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model}</option>)}
      </select></label>
      <label className="text-sm font-semibold">Druckdatei<input name="file" type="file" required accept=".gcode.3mf,.3mf" className={field} /></label>
      <label className="text-sm font-semibold">Platte in der Datei<input name="plate" type="number" min={1} max={100} defaultValue={1} required className={field} /></label>
      <p className="text-sm text-muted-foreground sm:col-span-2">Die Zuführung wird vor jedem Start automatisch anhand der Materialvorgabe des Druckers gewählt. Aktuell werden Druckdateien mit genau einem Filament und einem Extruder unterstützt.</p>
      <div className="sm:col-span-2"><Button type="submit" kind="primary" loading={uploading}>Vorlage speichern</Button></div>
    </fieldset></form>
    {uploadMessage && <p role="status" className="mt-3 text-sm">{uploadMessage}</p>}
  </details>;
}
