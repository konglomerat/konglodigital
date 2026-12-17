"use client";

// Zuständige Personen wählen: Liste mit Häkchen, ab vielen Personen mit Suche.
// Steht in einem Popover (Composer) oder direkt in den Details einer Aufgabe.
import { useState } from "react";

import { cn } from "@/components/knglmrt/FieldShell";
import type { TaskPerson } from "@/lib/tasks/types";

/** „Max Mustermann“ → „MM“, „eva@verein.de“ → „E“. */
export const initials = (name: string) =>
  name
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");

/** Kleine Namenskreise; ab vier Personen „+n“. */
export function AssigneeBadges({
  ids,
  people,
  className,
}: {
  ids: string[];
  people: TaskPerson[];
  className?: string;
}) {
  if (!ids.length) return null;
  const byId = new Map(people.map((person) => [person.id, person]));
  const names = ids.map((id) => byId.get(id)?.name ?? "?");
  const shown = names.slice(0, 3);
  return (
    <span
      title={`Zuständig: ${names.join(", ")}`}
      className={cn("flex flex-none items-center", className)}
    >
      {shown.map((name, index) => (
        <span
          key={`${name}-${index}`}
          className="-ml-1 flex h-[20px] min-w-[20px] items-center justify-center rounded-full border border-white bg-[#2e3846] px-1 font-num text-[9px] font-bold text-white first:ml-0"
        >
          {initials(name)}
        </span>
      ))}
      {names.length > shown.length ? (
        <span className="ml-1 font-num text-[11px] text-[#6b727c]">
          +{names.length - shown.length}
        </span>
      ) : null}
    </span>
  );
}

export default function AssigneePicker({
  people,
  value,
  onChange,
  me,
}: {
  people: TaskPerson[];
  value: string[];
  onChange: (next: string[]) => void;
  /** Eigene ID: steht oben. */
  me?: string | null;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const sorted = [...people].sort((a, b) =>
    a.id === me ? -1 : b.id === me ? 1 : a.name.localeCompare(b.name, "de"),
  );
  const visible = needle
    ? sorted.filter(
        (person) =>
          person.name.toLowerCase().includes(needle) || person.email.toLowerCase().includes(needle),
      )
    : sorted;
  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((entry) => entry !== id) : [...value, id]);

  return (
    <div className="flex flex-col">
      {people.length > 8 ? (
        <input
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Person suchen"
          aria-label="Person suchen"
          className="mx-3 mb-1 mt-2 border-b-[0.5px] border-[#c1c3c9] bg-transparent py-1 text-[13px] outline-none"
        />
      ) : null}
      <div className="flex max-h-[240px] flex-col overflow-y-auto py-1">
        {visible.map((person) => {
          const checked = value.includes(person.id);
          return (
            <label
              key={person.id}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 px-3 py-[7px] text-[13px] leading-[18px] hover:bg-[#f3f3f3]",
                checked && "bg-[#faecf1]",
              )}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggle(person.id)}
                className="accent-[var(--knglmrt-pink-100)]"
              />
              <span className="min-w-0 flex-1 truncate">
                {person.name}
                {person.id === me ? " (ich)" : ""}
              </span>
            </label>
          );
        })}
        {visible.length === 0 ? (
          <p className="m-0 px-3 py-2 text-[13px] text-[#6b727c]">Niemand gefunden</p>
        ) : null}
      </div>
    </div>
  );
}
