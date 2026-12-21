"use client";

// Details einer Aufgabe im kleinen Dialog — und dasselbe Formular zum
// Bearbeiten und Anlegen. Eingeblendete Aufgaben (aus anderen Listen) zeigt
// er nur; abhaken geht dort über die Karte.
import { useState } from "react";
import type { ReactNode } from "react";

import Button from "@/components/knglmrt/Button";
import Choice from "@/components/knglmrt/Choice";
import Dialog from "@/components/knglmrt/Dialog";
import Field from "@/components/knglmrt/Field";
import NativeSelect from "@/components/knglmrt/NativeSelect";
import Textarea from "@/components/knglmrt/Textarea";
import { dueText, isOverdue, parseIsoDate, shortDate, startOfDay } from "@/lib/tasks/format";
import type { Task, TaskPerson, TaskPriority, TaskProject } from "@/lib/tasks/types";

import { formatDateTime, gmailUrl } from "./api";
import ProjectLabel from "./ProjectLabel";
import { PRIORITIES } from "./TaskComposer";
import type { ProjectColor } from "@/lib/tasks/types";

export type TaskForm = {
  title: string;
  projectId: string;
  dueDate: string | null;
  priority: TaskPriority | null;
  notes: string | null;
  assignees: string[];
};

type Mode = { kind: "view"; task: Task } | { kind: "new" };

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="knglmrt-label pt-[3px] text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0">{children}</dd>
    </>
  );
}

function TaskFormFields({
  form,
  setForm,
  projects,
  people,
  me,
}: {
  form: TaskForm;
  setForm: (next: TaskForm) => void;
  projects: TaskProject[];
  people: TaskPerson[];
  me: string | null;
}) {
  const sortedPeople = [...people].sort((a, b) =>
    a.id === me ? -1 : b.id === me ? 1 : a.name.localeCompare(b.name, "de"),
  );
  return (
    <div className="flex flex-col gap-4">
      <Field
        autoFocus
        label="Titel"
        required
        value={form.title}
        onChange={(event) => setForm({ ...form, title: event.target.value })}
      />
      <NativeSelect
        label="Projekt"
        value={form.projectId}
        onChange={(event) => setForm({ ...form, projectId: event.target.value })}
      >
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}
          </option>
        ))}
      </NativeSelect>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Fällig"
          type="date"
          kind="mono"
          value={form.dueDate ?? ""}
          onChange={(event) => setForm({ ...form, dueDate: event.target.value || null })}
        />
        <NativeSelect
          label="Priorität"
          value={form.priority ?? ""}
          onChange={(event) =>
            setForm({
              ...form,
              priority: event.target.value ? (Number(event.target.value) as TaskPriority) : null,
            })
          }
        >
          <option value="">Keine</option>
          {([1, 2, 3] as const).map((value) => (
            <option key={value} value={value}>
              {PRIORITIES[value].label}
            </option>
          ))}
        </NativeSelect>
      </div>
      <Textarea
        label="Notiz"
        rows={3}
        value={form.notes ?? ""}
        onChange={(event) => setForm({ ...form, notes: event.target.value })}
      />
      {people.length ? (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="knglmrt-label mb-2">Zuständig</legend>
          <div className="flex max-h-[200px] flex-col gap-2 overflow-y-auto pr-1">
            {sortedPeople.map((person) => (
              <Choice
                key={person.id}
                label={person.id === me ? `${person.name} (ich)` : person.name}
                checked={form.assignees.includes(person.id)}
                onChange={() =>
                  setForm({
                    ...form,
                    assignees: form.assignees.includes(person.id)
                      ? form.assignees.filter((id) => id !== person.id)
                      : [...form.assignees, person.id],
                  })
                }
              />
            ))}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}

const formOf = (task: Task): TaskForm => ({
  title: task.title,
  projectId: task.projectId,
  dueDate: task.dueDate,
  priority: task.priority,
  notes: task.notes ?? null,
  assignees: task.assignees ?? [],
});

export default function TaskDialog({
  mode,
  projects,
  colorOf,
  laneName,
  people,
  me,
  defaultProjectId,
  onClose,
  onCreate,
  onSave,
  onDelete,
}: {
  mode: Mode;
  /** Projekte der Liste, ohne eingeblendete. */
  projects: TaskProject[];
  colorOf: (projectId: string) => ProjectColor;
  laneName: (task: Task) => string;
  people: TaskPerson[];
  me: string | null;
  defaultProjectId: string | null;
  onClose: () => void;
  onCreate: (form: TaskForm) => Promise<boolean>;
  onSave: (task: Task, form: TaskForm) => Promise<boolean>;
  onDelete: (task: Task) => Promise<boolean>;
}) {
  const task = mode.kind === "view" ? mode.task : null;
  // Eingeblendet aus einer anderen Liste oder aus einem anderen Bereich: nur ansehen.
  const readOnly = !!task && (!!task.origin || !!task.href);
  const [editing, setEditing] = useState(mode.kind === "new");
  const [form, setForm] = useState<TaskForm>(() =>
    task
      ? formOf(task)
      : {
          title: "",
          projectId: defaultProjectId ?? projects[0]?.id ?? "",
          dueDate: null,
          priority: null,
          notes: null,
          assignees: [],
        },
  );
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const today = startOfDay(new Date());

  const nameOf = (id: string) => people.find((person) => person.id === id)?.name ?? "Unbekannt";
  const project = task ? projects.find((entry) => entry.id === task.projectId) : null;

  const submit = async () => {
    if (!form.title.trim() || !form.projectId || saving) return;
    setSaving(true);
    const ok = task ? await onSave(task, form) : await onCreate(form);
    setSaving(false);
    if (ok) {
      if (task) setEditing(false);
      else onClose();
    }
  };

  const remove = async () => {
    if (!task || saving) return;
    setSaving(true);
    const ok = await onDelete(task);
    setSaving(false);
    if (ok) onClose();
  };

  const title = mode.kind === "new" ? "Neue Aufgabe" : editing ? "Aufgabe bearbeiten" : "Aufgabe";

  let actions: ReactNode;
  if (editing) {
    actions = (
      <>
        <Button
          kind="secondary"
          onClick={() => (task ? (setForm(formOf(task)), setEditing(false)) : onClose())}
          disabled={saving}
        >
          Abbrechen
        </Button>
        <Button
          kind="primary"
          loading={saving}
          disabled={!form.title.trim() || !form.projectId}
          onClick={() => void submit()}
        >
          {task ? "Speichern" : "Anlegen"}
        </Button>
      </>
    );
  } else if (confirmDelete) {
    actions = (
      <>
        <Button kind="secondary" onClick={() => setConfirmDelete(false)} disabled={saving}>
          Behalten
        </Button>
        <Button kind="danger-primary" loading={saving} onClick={() => void remove()}>
          Endgültig löschen
        </Button>
      </>
    );
  } else {
    actions = (
      <>
        {readOnly ? null : (
          <Button kind="danger-secondary" onClick={() => setConfirmDelete(true)} className="mr-auto">
            Löschen
          </Button>
        )}
        {readOnly ? null : (
          <Button kind="secondary" onClick={() => setEditing(true)}>
            Bearbeiten
          </Button>
        )}
        <Button kind="primary" onClick={onClose}>
          Schließen
        </Button>
      </>
    );
  }

  const due = task ? parseIsoDate(task.dueDate) : null;

  return (
    <Dialog open title={title} width={560} onCancel={onClose} actions={actions}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
        className="contents"
      >
        {editing ? (
          <TaskFormFields
            form={form}
            setForm={setForm}
            projects={projects}
            people={people}
            me={me}
          />
        ) : task ? (
          <div className="flex flex-col gap-4">
            <h3 className={task.doneAt ? "text-muted-foreground line-through" : undefined}>
              {task.title}
            </h3>
            <dl className="m-0 grid grid-cols-[120px_minmax(0,1fr)] gap-x-4 gap-y-2.5">
              <Detail label="Projekt">
                {task.origin ? (
                  <ProjectLabel name={task.origin} color="grau" />
                ) : project ? (
                  <ProjectLabel name={project.name} color={colorOf(project.id)} />
                ) : (
                  "–"
                )}
              </Detail>
              <Detail label="Lane">{laneName(task)}</Detail>
              <Detail label="Fällig">
                {due ? (
                  <span
                    className={`font-num text-[length:var(--ui-size-num)] ${
                      isOverdue(task, today) ? "text-primary" : ""
                    }`}
                  >
                    {dueText(task, today) || shortDate(due, today)}
                  </span>
                ) : (
                  "Kein Datum"
                )}
              </Detail>
              <Detail label="Priorität">
                {task.priority ? PRIORITIES[task.priority].label : "Keine"}
              </Detail>
              <Detail label="Zuständig">
                {task.assignees?.length ? task.assignees.map(nameOf).join(", ") : "Niemand"}
              </Detail>
              {task.notes ? (
                <Detail label="Notiz">
                  <p className="m-0 whitespace-pre-line">{task.notes}</p>
                </Detail>
              ) : null}
            </dl>
            {task.source ? (
              <div className="flex flex-col gap-1 bg-muted px-4 py-3">
                <span className="knglmrt-label text-muted-foreground">Aus einer Mail</span>
                {task.source.subject ? <span className="font-bold">{task.source.subject}</span> : null}
                {task.source.from ? <span>Von {task.source.from}</span> : null}
                {task.source.date ? (
                  <span className="font-num text-[length:var(--ui-size-num)] text-muted-foreground">
                    {formatDateTime(task.source.date)}
                  </span>
                ) : null}
                {task.source.snippet ? (
                  <p className="m-0 line-clamp-4 whitespace-pre-line text-muted-foreground">
                    {task.source.snippet}
                  </p>
                ) : null}
                {task.source.messageId ? (
                  <a href={gmailUrl(task.source.messageId)} target="_blank" rel="noreferrer">
                    In Gmail öffnen
                  </a>
                ) : null}
              </div>
            ) : null}
            <p className="m-0 text-[15px] leading-5 text-muted-foreground">
              Angelegt
              {task.createdBy ? ` von ${nameOf(task.createdBy)}` : ""}
              {task.createdAt ? ` · ${formatDateTime(task.createdAt)}` : ""}
            </p>
            {confirmDelete ? (
              <p className="m-0 font-bold text-destructive">
                Die Aufgabe wird gelöscht. Das lässt sich nicht rückgängig machen.
              </p>
            ) : null}
          </div>
        ) : null}
      </form>
    </Dialog>
  );
}
