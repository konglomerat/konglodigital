"use client";
import { useState, type ReactNode } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleInfo } from "@fortawesome/free-solid-svg-icons";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";

export default function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <Tooltip open={open} onOpenChange={setOpen}>
    <TooltipTrigger asChild>
      <button type="button" aria-label={label} className="inline-grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-2"
        onClick={event => { event.preventDefault(); setOpen(true); }}>
        <FontAwesomeIcon icon={faCircleInfo} aria-hidden="true" />
      </button>
    </TooltipTrigger>
    <TooltipContent collisionPadding={8}>{children}</TooltipContent>
  </Tooltip>;
}
