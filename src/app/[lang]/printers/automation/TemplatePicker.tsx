"use client";

import { useState } from "react";
import ReactSelect from "../../components/ui/react-select";
import type { TemplateChoice } from "@/lib/printer-automation/types";

function Thumbnail({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  const frame = "grid size-12 shrink-0 place-items-center overflow-hidden rounded border border-border bg-muted";
  return <span className={frame}>{failed
    ? <span className="text-center text-[10px] leading-tight text-muted-foreground">Kein Bild</span>
    // eslint-disable-next-line @next/next/no-img-element
    : <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} className="size-full object-contain" />}</span>;
}

export default function TemplatePicker({ printerId, model, choices, selected, disabled, onChange }: {
  printerId: string; model: string; choices: TemplateChoice[]; selected?: TemplateChoice;
  disabled: boolean; onChange: (id: string) => void;
}) {
  const inputId = `template-${printerId}`;
  return <div className="min-w-0">
    <label htmlFor={inputId} className="text-sm font-semibold">Druckvorlage</label>
    <ReactSelect<TemplateChoice> instanceId={inputId} inputId={inputId} className="mt-1 text-sm"
      options={choices} value={selected ?? null} isDisabled={disabled} isClearable
      placeholder="Vorlage auswählen" noOptionsMessage={({ inputValue }) => inputValue ? "Keine passende Vorlage gefunden." : `Keine Vorlagen für ${model} vorhanden.`}
      getOptionValue={option => option.id} getOptionLabel={option => `${option.name} · Platte ${option.plate}`}
      onChange={option => onChange(option?.id ?? "")} menuPlacement="auto"
      formatOptionLabel={option => <span className="flex min-w-0 items-center gap-2 py-0.5">
        <Thumbnail key={option.image} src={option.image} />
        <span className="min-w-0 whitespace-normal leading-tight"><strong>{option.name}</strong>
          <small className="mt-0.5 block">Platte {option.plate}{!option.loopSupported && " · nur manueller Druck"}</small>
        </span>
      </span>} />
  </div>;
}
