"use client";

// Projekte einer Liste verwalten: Farbe des Labels wählen, neue anlegen,
// löschen. Projekte ordnen in den Lanes nichts an — sie sind nur Labels.
import { useState } from "react";

import Button from "@/components/knglmrt/Button";
import Dialog from "@/components/knglmrt/Dialog";
import Field from "@/components/knglmrt/Field";
import { cn } from "@/components/knglmrt/FieldShell";
import { PROJECT_COLORS } from "@/lib/tasks/types";
import type { ProjectColor, TaskProject } from "@/lib/tasks/types";

import ProjectLabel, { LABEL_COLORS } from "./ProjectLabel";

function ColorPicker({
  value,
  onChange,
  name,
}: {
  value: ProjectColor;
  onChange: (color: ProjectColor) => void;
  name: string;
}) {
  return (
    <div role="radiogroup" aria-label={`Farbe für ${name}`} className="flex gap-1.5">
      {PROJECT_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={LABEL_COLORS[color].name}
          title={LABEL_COLORS[color].name}
          onClick={() => onChange(color)}
          className={cn(
            "flex h-8 w-8 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
            value === color ? "outline-2 outline-offset-1 outline-foreground outline-solid" : "",
          )}
          style={{ background: LABEL_COLORS[color].tint }}
        >
          <span className="h-3 w-3" style={{ background: LABEL_COLORS[color].mark }} />
        </button>
      ))}
    </div>
  );
}

export default function ProjectsDialog({
  projects,
  colorOf,
  taskCount,
  nextColor,
  onClose,
  onCreate,
  onColor,
  onDelete,
}: {
  projects: TaskProject[];
  colorOf: (projectId: string) => ProjectColor;
  taskCount: (projectId: string) => number;
  nextColor: ProjectColor;
  onClose: () => void;
  onCreate: (name: string, color: ProjectColor) => Promise<boolean>;
  onColor: (project: TaskProject, color: ProjectColor) => void;
  onDelete: (project: TaskProject) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<ProjectColor | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);

  const create = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    const ok = await onCreate(name.trim(), color ?? nextColor);
    setSaving(false);
    if (ok) {
      setName("");
      setColor(null);
    }
  };

  return (
    <Dialog
      open
      title="Projekte"
      width={600}
      onCancel={onClose}
      actions={
        <Button kind="primary" onClick={onClose}>
          Fertig
        </Button>
      }
    >
      <p className="m-0">Projekte erscheinen als farbige Labels auf den Karten.</p>
      <ul className="m-0 flex list-none flex-col p-0">
        {projects.map((project) => {
          const count = taskCount(project.id);
          const confirming = deleting === project.id;
          return (
            <li
              key={project.id}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border py-3"
            >
              <div className="min-w-[160px] flex-1">
                <ProjectLabel name={project.name} color={colorOf(project.id)} />
              </div>
              {confirming ? (
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-[15px] leading-5 text-destructive">
                    {count
                      ? `Löscht auch ${count === 1 ? "die Aufgabe" : `${count} Aufgaben`}.`
                      : "Keine Aufgaben darin."}
                  </span>
                  <Button kind="secondary" onClick={() => setDeleting(null)}>
                    Behalten
                  </Button>
                  <Button
                    kind="danger-primary"
                   
                    onClick={async () => {
                      if (await onDelete(project)) setDeleting(null);
                    }}
                  >
                    Löschen
                  </Button>
                </div>
              ) : (
                <>
                  <ColorPicker
                    name={project.name}
                    value={colorOf(project.id)}
                    onChange={(next) => onColor(project, next)}
                  />
                  <Button kind="ghost" onClick={() => setDeleting(project.id)}>
                    Löschen
                  </Button>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
        className="flex flex-col gap-3 border-t border-border pt-4"
      >
        <Field
          label="Neues Projekt"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ColorPicker
            name="das neue Projekt"
            value={color ?? nextColor}
            onChange={setColor}
          />
          <Button type="submit" kind="secondary" loading={saving} disabled={!name.trim()}>
            Projekt anlegen
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
