import type { ReactNode } from "react";

/** Nummerierter Abschnitt: pinke Ziffer, Überschrift, optional etwas rechts. */
export default function FormStep({
  number,
  title,
  note,
  action,
  children,
}: {
  number: number;
  title: string;
  /** Kurzer Zusatz hinter der Überschrift. */
  note?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <span
            aria-hidden="true"
            className="font-num text-[length:var(--ui-size-card)] font-bold text-primary"
          >
            {number}
          </span>
          <h2 className="knglmrt-card-title text-foreground">{title}</h2>
          {note ? <span className="text-muted-foreground">{note}</span> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
