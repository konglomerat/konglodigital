"use client";
import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faImage } from "@fortawesome/free-solid-svg-icons";
import Button from "@/components/knglmrt/Button";
import Dialog from "@/components/knglmrt/Dialog";

export default function JobPreview({ url, title, large = false }: { url?: string; title: string; large?: boolean }) {
  const [failedUrl, setFailedUrl] = useState("");
  const [open, setOpen] = useState(false);
  const frame = `grid ${large ? "size-20 lg:size-28" : "size-12"} shrink-0 place-items-center overflow-hidden rounded border border-border bg-muted`;
  if (!url || !(url.startsWith("https://") || url.startsWith("/api/admin/printer-automation/templates?")) || url === failedUrl) return <span className={frame} title="Keine Modellvorschau verfügbar">
    {large ? <span className="px-1 text-center text-xs text-muted-foreground">Kein Auftragsbild</span> : <FontAwesomeIcon icon={faImage} aria-label="Keine Vorschau verfügbar" className="text-muted-foreground" />}
  </span>;
  return <>
    <button type="button" aria-label={`Vorschau von ${title} vergrößern`} aria-haspopup="dialog"
      className={`${frame} cursor-zoom-in hover:border-primary focus-visible:outline-primary`} onClick={() => setOpen(true)}>
      {/* The cloud supplies a temporary image URL for this print. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedUrl(url)} className="size-full object-contain" />
    </button>
    {open && <Dialog open title={title} width="min(42rem, 100%)" onCancel={() => setOpen(false)}
      actions={<Button size="chip" onClick={() => setOpen(false)}>Schließen</Button>}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={`Modellvorschau von ${title}`} referrerPolicy="no-referrer" className="max-h-[65dvh] w-full object-contain" />
    </Dialog>}
  </>;
}
