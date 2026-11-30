import { fetchPrinterMetadataCached } from "@/lib/bambu-cloud";
import { loadAutomationData } from "@/lib/printer-automation/store";
import JobPreview from "../JobPreview";
import TemplateUpload from "./TemplateUpload";
import Link from "next/link";
import { redirect } from "next/navigation";
import { can } from "@/lib/access/access";
import { getServerAccess, getServerSession } from "@/lib/server-session";
import { readPreparedTemplates } from "@/lib/printer-automation/prepared-templates";

export default async function PreparedTemplatesPage() {
  if (!(await getServerSession()).user) redirect("/login?redirectedFrom=/printers/automation/vorlagen");
  if (!can(await getServerAccess(), "ressort.admin")) return <h1>Admin-Zugriff erforderlich</h1>;
  const [templates, devices, stored] = await Promise.all([
    readPreparedTemplates(),
    fetchPrinterMetadataCached().catch(() => []),
    loadAutomationData().catch(() => null),
  ]);
  const printers = devices.map(({ id, name, model }) => ({ id, name, model })).sort((a, b) => a.name.localeCompare(b.name, "de"));
  const unavailable = !stored ? "Der Vorlagenspeicher ist gerade nicht erreichbar."
    : !printers.length ? "Aktuell sind keine Drucker für den Upload verfügbar." : null;
  const groups = [...new Set(templates.map(row => row.group))];
  return <div className="space-y-5">
    <Link href="/printers/automation" className="text-sm font-bold text-primary hover:underline">← Zur Druckautomatik</Link>
    <h1 className="text-3xl font-bold">Druckvorlagen</h1>
    <TemplateUpload printers={printers} unavailable={unavailable} />
    {Boolean(stored?.templates.length) && <section>
      <h2 className="mb-2 text-xl font-bold">Hinterlegte Druckvorlagen</h2>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{stored?.templates.filter((t, i, all) =>
        all.findIndex(v => v.name === t.name && v.model === t.model && v.plate === t.plate && v.sha256 === t.sha256) === i
      ).map(t => <li key={t.id} className="flex items-center gap-3 rounded-md border border-border p-3">
        <JobPreview url={`/api/admin/printer-automation/templates?id=${t.id}`} title={t.name} />
        <div className="min-w-0"><strong>{t.name}</strong><details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">{t.model} · Platte {t.plate}</summary><p className="break-all">{t.file_name}</p>
        </details></div>
      </li>)}</ul>
    </section>}
    {!templates.length && <p>Hier sind noch keine lokalen Vorlagen hinterlegt.</p>}
    {groups.map(group => <section key={group}>
      <h2 className="mb-3 text-xl font-bold">{group}</h2>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {templates.filter(row => row.group === group).map(row => {
          const url = `/api/admin/printer-automation/vorlagen?id=${encodeURIComponent(row.id)}`;
          const title = `${row.part} · ${row.model.replace(/^Bambu Lab /, "")}`;
          return <li key={row.id} className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-card p-3">
            <a href={url + "&format=image"} target="_blank" rel="noreferrer" aria-label={`Vorschau vergrößern: ${title}, Platte ${row.sourcePlate}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url + "&format=image"} alt={`Druckplatte für ${title}`} loading="lazy" className="h-32 w-full rounded bg-muted object-contain" />
            </a>
            <h3 className="font-bold">{title}</h3>
            <p className="text-sm">Platte {row.sourcePlate}{row.plateName && ` · ${row.plateName}`}{row.plate && row.plate !== row.sourcePlate && ` · im Export Platte ${row.plate}`}</p>
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">{row.materials.join(" / ")} · Düse {[...new Set(row.nozzles)].join(" / ")} mm</summary>
              <p className="mt-1 break-words">{row.source} · {new Date(row.date + "T12:00:00").toLocaleDateString("de-DE")}</p>
              {!row.automationProfileSupported && <p>Die aktuelle Dauerschleife unterstützt dieses Drucker- oder Filamentprofil noch nicht.</p>}
            </details>
            {row.warning && <p className="text-sm text-warning">{row.warning}</p>}
            {!row.ready && <p className="text-sm text-warning">{row.reason || "Projekt in Bambu Studio prüfen und slicen."}</p>}
            <a href={url + "&format=file"} className="mt-auto font-bold text-primary underline">{row.ready ? "Druckdatei herunterladen" : "3MF-Projekt herunterladen"}</a>
          </li>;
        })}
      </ul>
    </section>)}
  </div>;
}
