"use client";

// Aufgaben einer Liste als Lanes (/admin/aufgaben). Jede Liste hat eigene
// Lanes — anfangs Neu, In Arbeit, Erledigt —, die man anlegen, umbenennen und
// entfernen kann. Karten wandern nur per Ziehen; das Häkchen schiebt sie in
// die Erledigt-Lane. Projekte sind farbige Labels und filtern die Karten.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DragEvent } from "react";

import Badge from "@/components/knglmrt/Badge";
import Button from "@/components/knglmrt/Button";
import Choice from "@/components/knglmrt/Choice";
import Dialog from "@/components/knglmrt/Dialog";
import Field from "@/components/knglmrt/Field";
import { cn } from "@/components/knglmrt/FieldShell";
import { dueText, isOverdue, startOfDay } from "@/lib/tasks/format";
import {
  firstDoneLane,
  firstOpenLane,
  laneOrderKey,
  nextProjectColor,
  positionBetween,
  projectColor,
  resolveLaneId,
  sortLaneTasks,
  sortLanes,
} from "@/lib/tasks/lane-order";
import type {
  ProjectColor,
  Task,
  TaskBoardData,
  TaskLane,
  TaskPerson,
  TaskProject,
} from "@/lib/tasks/types";

import { loadPeople, request } from "./api";
import ProjectLabel from "./ProjectLabel";
import ProjectsDialog from "./ProjectsDialog";
import { PRIORITIES, useCloseOnOutsideClick } from "./TaskComposer";
import TaskDialog, { type TaskForm } from "./TaskDialog";

/** Wohin eine gezogene Karte fällt: vor `beforeId`, ohne ans Ende der Lane. */
type DropTarget = { laneId: string; beforeId: string | null };

const isMovable = (task: Task) => !task.origin && !task.href;

function PencilIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M3 13h2.5L13 5.5 10.5 3 3 10.5V13Z"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function DropMarker() {
  return <div aria-hidden="true" className="h-[3px] flex-none bg-primary" />;
}

function TaskCard({
  task,
  label,
  people,
  today,
  dragging,
  onToggle,
  onOpen,
  onDragStart,
  onDragEnd,
  onDragOver,
}: {
  task: Task;
  label: { name: string; color: ProjectColor } | null;
  people: TaskPerson[];
  today: Date;
  dragging: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onDragStart: (event: DragEvent) => void;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLElement>) => void;
}) {
  const done = !!task.doneAt;
  const due = done ? "" : dueText(task, today);
  const movable = isMovable(task);
  const names = (task.assignees ?? [])
    .map((id) => people.find((person) => person.id === id)?.name)
    .filter(Boolean);
  return (
    <article
      draggable={movable}
      onDragStart={movable ? onDragStart : undefined}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      className={cn(
        "flex gap-3 border border-border bg-card p-3",
        movable && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-40",
      )}
    >
      {task.href ? (
        <span aria-hidden="true" className="mt-0.5 flex h-5 w-5 flex-none items-center justify-center text-primary">
          →
        </span>
      ) : (
        <Choice
          mark="check"
          checked={done}
          onChange={onToggle}
          aria-label={done ? `„${task.title}“ wieder öffnen` : `„${task.title}“ abhaken`}
          className="flex-none"
        />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {label || (!done && task.priority) ? (
          <div className="flex flex-wrap items-center gap-2">
            {label ? <ProjectLabel name={label.name} color={label.color} /> : null}
            {!done && task.priority ? (
              <span className="inline-flex items-center gap-1.5 text-[15px] leading-5 text-muted-foreground">
                <span
                  aria-hidden="true"
                  className="h-[9px] w-[9px] flex-none"
                  style={{ background: PRIORITIES[task.priority].mark }}
                />
                {PRIORITIES[task.priority].label}
              </span>
            ) : null}
          </div>
        ) : null}
        {task.href ? (
          <Link href={task.href} className="text-foreground hover:text-primary hover:underline">
            {task.title}
          </Link>
        ) : (
          <button
            type="button"
            onClick={onOpen}
            className={cn(
              "cursor-pointer text-left hover:text-primary hover:underline",
              done ? "text-muted-foreground line-through" : "text-foreground",
            )}
          >
            {task.title}
          </button>
        )}
        {due || names.length || task.source ? (
          <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[15px] leading-5 text-muted-foreground">
            {due ? (
              <span
                className={cn(
                  "font-num text-[length:var(--ui-size-num)]",
                  isOverdue(task, today) ? "text-primary" : "text-foreground",
                )}
              >
                {due}
              </span>
            ) : null}
            {names.length ? <span>{names.join(", ")}</span> : null}
            {task.source ? <span>Aus einer Mail</span> : null}
          </div>
        ) : null}
      </div>
    </article>
  );
}

function LaneEditor({
  lane,
  canRemove,
  onSave,
  onCancel,
  onRemove,
}: {
  lane: TaskLane;
  canRemove: boolean;
  onSave: (change: { name: string; isDone: boolean }) => Promise<boolean>;
  onCancel: () => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState(lane.name);
  const [isDone, setIsDone] = useState(lane.isDone);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (!name.trim() || saving) return;
    setSaving(true);
    const ok = await onSave({ name: name.trim(), isDone });
    setSaving(false);
    if (ok) onCancel();
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") onCancel();
      }}
      className="flex flex-col gap-3 knglmrt-border bg-card p-3"
    >
      <Field autoFocus label="Name der Lane" value={name} onChange={(event) => setName(event.target.value)} />
      <Choice
        label="Karten hier gelten als erledigt"
        checked={isDone}
        onChange={(event) => setIsDone(event.target.checked)}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" kind="primary" loading={saving} disabled={!name.trim()}>
          Speichern
        </Button>
        <Button kind="quiet" onClick={onCancel}>
          Abbrechen
        </Button>
        {canRemove ? (
          <Button kind="danger-secondary" onClick={onRemove} className="ml-auto">
            Entfernen
          </Button>
        ) : null}
      </div>
    </form>
  );
}

export default function TaskLanes({ board, active = true }: { board: string; active?: boolean }) {
  const [data, setData] = useState<TaskBoardData | null>(null);
  const [people, setPeople] = useState<TaskPerson[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const [dialog, setDialog] = useState<{ kind: "view"; taskId: string } | { kind: "new" } | null>(null);
  const [showProjects, setShowProjects] = useState(false);
  const [editingLane, setEditingLane] = useState<string | null>(null);
  const [removingLane, setRemovingLane] = useState<TaskLane | null>(null);
  const [addingLane, setAddingLane] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useCloseOnOutsideClick(menuOpen, "[data-lanes-menu]", closeMenu);
  const today = startOfDay(new Date());

  const load = useCallback(
    () =>
      request<TaskBoardData>(`/api/tasks?board=${encodeURIComponent(board)}`).then(
        (next) => {
          setData(next);
          setError(null);
        },
        (loadError: Error) => setError(loadError.message),
      ),
    [board],
  );

  useEffect(() => {
    void load();
  }, [load]);

  // Wieder sichtbar geworden (anderer Reiter): im Hintergrund auffrischen.
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) void load();
    wasActive.current = active;
  }, [active, load]);

  useEffect(() => {
    loadPeople().then(
      (result) => {
        setPeople(result.people);
        setMe(result.me);
      },
      () => setPeople([]),
    );
  }, []);

  const fail = (failure: unknown) => {
    setError((failure as Error).message);
    void load();
    return false;
  };

  const lanes = data ? sortLanes(data.lanes) : [];
  const realProjects = data?.projects.filter((project) => !project.virtual) ?? [];
  const colorOf = (projectId: string): ProjectColor => {
    const project = data?.projects.find((entry) => entry.id === projectId);
    if (!project || project.virtual) return "grau";
    return projectColor(project, realProjects);
  };
  const labelOf = (task: Task) => {
    if (task.origin) return { name: task.origin, color: "grau" as const };
    const project = data?.projects.find((entry) => entry.id === task.projectId);
    return project ? { name: project.name, color: colorOf(project.id) } : null;
  };
  const laneOf = (task: Task) => resolveLaneId(task, lanes);
  const laneName = (task: Task) => lanes.find((lane) => lane.id === laneOf(task))?.name ?? "–";
  const visibleTasks = (data?.tasks ?? []).filter((task) => !filter || task.projectId === filter);
  const tasksIn = (laneId: string) =>
    sortLaneTasks(visibleTasks.filter((task) => laneOf(task) === laneId));

  const replaceTask = (task: Task) =>
    setData((current) =>
      current
        ? { ...current, tasks: current.tasks.map((entry) => (entry.id === task.id ? task : entry)) }
        : current,
    );

  /** Gespeicherte Fassung übernehmen; eingeblendete behalten Projekt und Herkunft. */
  const keepView = (before: Task, saved: Task): Task =>
    before.origin
      ? { ...before, ...saved, projectId: before.projectId, origin: before.origin, laneId: null }
      : { ...before, ...saved };

  // ── Ziehen ──────────────────────────────────────────────────────────────
  const onCardDragOver = (laneId: string, task: Task, event: DragEvent<HTMLElement>) => {
    if (!dragId) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = "move";
    const box = event.currentTarget.getBoundingClientRect();
    const upper = event.clientY < box.top + box.height / 2;
    const list = tasksIn(laneId).filter((entry) => entry.id !== dragId);
    const index = list.findIndex((entry) => entry.id === task.id);
    const beforeId = upper ? task.id : (list[index + 1]?.id ?? null);
    if (dropTarget?.laneId !== laneId || dropTarget.beforeId !== beforeId) {
      setDropTarget({ laneId, beforeId });
    }
  };

  const onLaneDragOver = (laneId: string, event: DragEvent) => {
    if (!dragId) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dropTarget?.laneId !== laneId || dropTarget.beforeId !== null) {
      setDropTarget({ laneId, beforeId: null });
    }
  };

  const endDrag = () => {
    setDragId(null);
    setDropTarget(null);
  };

  const drop = async (event: DragEvent) => {
    event.preventDefault();
    const task = data?.tasks.find((entry) => entry.id === dragId);
    const target = dropTarget;
    endDrag();
    if (!task || !target) return;
    const lane = lanes.find((entry) => entry.id === target.laneId);
    if (!lane) return;
    // Ohne Filter einsortieren: Nachbarn aus allen Karten der Lane.
    const list = sortLaneTasks(
      (data?.tasks ?? []).filter((entry) => laneOf(entry) === lane.id && entry.id !== task.id),
    );
    const index = target.beforeId
      ? list.findIndex((entry) => entry.id === target.beforeId)
      : list.length;
    const at = index < 0 ? list.length : index;
    const before = list[at - 1] ?? null;
    const after = list[at] ?? null;
    if (laneOf(task) === lane.id) {
      const own = sortLaneTasks(
        (data?.tasks ?? []).filter((entry) => laneOf(entry) === lane.id),
      );
      const ownIndex = own.findIndex((entry) => entry.id === task.id);
      if ((own[ownIndex - 1] ?? null) === before && (own[ownIndex + 1] ?? null) === after) return;
    }
    const position = positionBetween(
      before ? laneOrderKey(before) : null,
      after ? laneOrderKey(after) : null,
    );
    const now = new Date().toISOString();
    replaceTask({
      ...task,
      laneId: lane.id,
      lanePosition: position,
      doneAt: lane.isDone ? (task.doneAt ?? now) : null,
    });
    try {
      const { task: saved } = await request<{ task: Task }>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ laneId: lane.id, position }),
      });
      replaceTask(keepView(task, saved));
    } catch (moveError) {
      fail(moveError);
    }
  };

  // ── Aufgaben ────────────────────────────────────────────────────────────
  const toggleTask = async (task: Task) => {
    const done = !task.doneAt;
    const current = lanes.find((lane) => lane.id === laneOf(task));
    // Wie der Server: abhaken schiebt oben in die Erledigt-Lane, öffnen aus
    // ihr heraus oben in die erste Lane.
    const target = done ? firstDoneLane(lanes) : current?.isDone ? firstOpenLane(lanes) : null;
    const top = target
      ? Math.min(0, ...tasksIn(target.id).map((entry) => laneOrderKey(entry))) - 1
      : task.lanePosition;
    replaceTask({
      ...task,
      doneAt: done ? new Date().toISOString() : null,
      ...(target && isMovable(task) ? { laneId: target.id, lanePosition: top } : {}),
    });
    try {
      const { task: saved } = await request<{ task: Task }>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify({ done }),
      });
      replaceTask(keepView(task, saved));
    } catch (saveError) {
      fail(saveError);
    }
  };

  const createTask = async (form: TaskForm) => {
    try {
      const { task } = await request<{ task: Task }>("/api/tasks", {
        method: "POST",
        body: JSON.stringify(form),
      });
      setData((current) => (current ? { ...current, tasks: [task, ...current.tasks] } : current));
      setError(null);
      return true;
    } catch (createError) {
      setError((createError as Error).message);
      return false;
    }
  };

  const saveTask = async (task: Task, form: TaskForm) => {
    try {
      const { task: saved } = await request<{ task: Task }>(`/api/tasks/${task.id}`, {
        method: "PATCH",
        body: JSON.stringify(form),
      });
      replaceTask(keepView(task, saved));
      setError(null);
      return true;
    } catch (saveError) {
      setError((saveError as Error).message);
      return false;
    }
  };

  const deleteTask = async (task: Task) => {
    try {
      await request(`/api/tasks/${task.id}`, { method: "DELETE" });
      setData((current) =>
        current ? { ...current, tasks: current.tasks.filter((entry) => entry.id !== task.id) } : current,
      );
      return true;
    } catch (deleteError) {
      setError((deleteError as Error).message);
      return false;
    }
  };

  // ── Lanes ───────────────────────────────────────────────────────────────
  const addLane = async () => {
    if (addingLane) return;
    setAddingLane(true);
    try {
      const { lane } = await request<{ lane: TaskLane }>("/api/tasks/lanes", {
        method: "POST",
        body: JSON.stringify({ board, name: "Neue Lane" }),
      });
      setData((current) => (current ? { ...current, lanes: [...current.lanes, lane] } : current));
      setEditingLane(lane.id);
      setError(null);
    } catch (addError) {
      setError((addError as Error).message);
    } finally {
      setAddingLane(false);
    }
  };

  const saveLane = async (lane: TaskLane, change: { name: string; isDone: boolean }) => {
    try {
      const { lane: saved } = await request<{ lane: TaskLane }>(`/api/tasks/lanes/${lane.id}`, {
        method: "PATCH",
        body: JSON.stringify(change),
      });
      setData((current) =>
        current
          ? { ...current, lanes: current.lanes.map((entry) => (entry.id === lane.id ? saved : entry)) }
          : current,
      );
      // Abhaken oder Öffnen der Karten darin: frisch laden.
      if (change.isDone !== lane.isDone) void load();
      setError(null);
      return true;
    } catch (saveError) {
      setError((saveError as Error).message);
      return false;
    }
  };

  const removeLane = async (lane: TaskLane) => {
    try {
      await request(`/api/tasks/lanes/${lane.id}`, { method: "DELETE" });
      setRemovingLane(null);
      setEditingLane(null);
      await load();
    } catch (removeError) {
      setRemovingLane(null);
      setError((removeError as Error).message);
    }
  };

  // ── Projekte ────────────────────────────────────────────────────────────
  const createProject = async (name: string, color: ProjectColor) => {
    try {
      const { project } = await request<{ project: TaskProject }>("/api/tasks/projects", {
        method: "POST",
        body: JSON.stringify({ board, name, color }),
      });
      setData((current) => (current ? { ...current, projects: [...current.projects, project] } : current));
      setError(null);
      return true;
    } catch (createError) {
      setError((createError as Error).message);
      return false;
    }
  };

  const setProjectColor = async (project: TaskProject, color: ProjectColor) => {
    setData((current) =>
      current
        ? {
            ...current,
            projects: current.projects.map((entry) => (entry.id === project.id ? { ...entry, color } : entry)),
          }
        : current,
    );
    try {
      await request(`/api/tasks/projects/${project.id}`, {
        method: "PATCH",
        body: JSON.stringify({ color }),
      });
    } catch (saveError) {
      fail(saveError);
    }
  };

  const deleteProject = async (project: TaskProject) => {
    try {
      await request(`/api/tasks/projects/${project.id}`, { method: "DELETE" });
      setData((current) =>
        current
          ? {
              ...current,
              projects: current.projects.filter((entry) => entry.id !== project.id),
              tasks: current.tasks.filter((task) => task.projectId !== project.id),
            }
          : current,
      );
      if (filter === project.id) setFilter(null);
      return true;
    } catch (deleteError) {
      setError((deleteError as Error).message);
      return false;
    }
  };

  if (!data) {
    return error ? (
      <p className="m-0 text-primary">{error}</p>
    ) : (
      <p className="m-0 text-muted-foreground">Lädt …</p>
    );
  }

  const dialogTask = dialog?.kind === "view" ? data.tasks.find((task) => task.id === dialog.taskId) : null;
  const filterProjects = data.projects.filter((project) =>
    project.virtual ? data.tasks.some((task) => task.projectId === project.id) : true,
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Nach Projekt filtern">
          <span className="knglmrt-label mr-1 text-muted-foreground">Projekte</span>
          {filterProjects.map((project) => {
            const on = filter === project.id;
            return (
              <button
                key={project.id}
                type="button"
                aria-pressed={on}
                onClick={() => setFilter(on ? null : project.id)}
                className={cn(
                  "cursor-pointer outline-offset-2 focus-visible:outline-2 focus-visible:outline-[var(--ring)]",
                  on && "outline-2 outline-foreground outline-solid",
                  filter && !on && "opacity-50 hover:opacity-100",
                )}
              >
                <ProjectLabel
                  name={project.name}
                  color={colorOf(project.id)}
                  className="px-2.5 py-1 text-[15px] leading-5"
                />
              </button>
            );
          })}
          {filter ? (
            <Button kind="ghost" onClick={() => setFilter(null)}>
              Alle zeigen
            </Button>
          ) : null}
        </div>
        <div className="flex items-center gap-2.5">
          <Button
            kind="primary"
            disabled={!realProjects.length}
            onClick={() => setDialog({ kind: "new" })}
          >
            Neue Aufgabe
          </Button>
          <div
            data-lanes-menu
            className="relative"
            onKeyDown={(event) => {
              if (event.key === "Escape") setMenuOpen(false);
            }}
          >
            <button
              type="button"
              aria-label="Weitere Aktionen"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((value) => !value)}
              className={cn(
                "flex h-11 w-11 cursor-pointer items-center justify-center gap-[3px] bg-muted hover:bg-[var(--ui-quiet-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]",
                menuOpen && "bg-[var(--ui-quiet-hover)]",
              )}
            >
              <span className="h-1 w-1 bg-foreground" />
              <span className="h-1 w-1 bg-foreground" />
              <span className="h-1 w-1 bg-foreground" />
            </button>
            {menuOpen ? (
              <div
                role="menu"
                className="absolute right-0 top-12 z-20 flex min-w-[240px] flex-col knglmrt-border bg-card py-1 shadow-[3px_3px_0_var(--hairline-color)]"
              >
                <button
                  type="button"
                  role="menuitem"
                  disabled={addingLane}
                  onClick={() => {
                    setMenuOpen(false);
                    void addLane();
                  }}
                  className="cursor-pointer px-4 py-2.5 text-left hover:bg-muted disabled:cursor-default disabled:text-muted-foreground"
                >
                  Lane hinzufügen
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    setShowProjects(true);
                  }}
                  className="cursor-pointer px-4 py-2.5 text-left hover:bg-muted"
                >
                  Projekte verwalten
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {error ? (
        <p className="m-0 knglmrt-border border-primary bg-card px-3 py-2 text-primary">{error}</p>
      ) : null}

      <div className="-mx-1 overflow-x-auto px-1 pb-3">
        <div className="flex min-w-max items-start gap-4">
          {lanes.map((lane) => {
            const cards = tasksIn(lane.id);
            const isTarget = !!dragId && dropTarget?.laneId === lane.id;
            const editing = editingLane === lane.id;
            return (
              <section
                key={lane.id}
                aria-label={lane.name}
                onDragOver={(event) => onLaneDragOver(lane.id, event)}
                onDrop={(event) => void drop(event)}
                className={cn(
                  "flex min-h-[240px] w-[340px] flex-col gap-2.5 p-2.5 transition-colors",
                  isTarget ? "bg-primary-soft outline-1 -outline-offset-1 outline-dashed outline-primary" : "bg-muted",
                )}
              >
                {editing ? (
                  <LaneEditor
                    lane={lane}
                    canRemove={lanes.length > 1}
                    onSave={(change) => saveLane(lane, change)}
                    onCancel={() => setEditingLane(null)}
                    onRemove={() => setRemovingLane(lane)}
                  />
                ) : (
                  <div className="flex items-center gap-2.5 py-1 pl-1.5">
                    <h3 className="m-0 min-w-0 truncate">{lane.name}</h3>
                    <span className="font-num text-[length:var(--ui-size-num)] text-muted-foreground">
                      {cards.length}
                    </span>
                    {lane.isDone ? <Badge tone="gebucht">erledigt</Badge> : null}
                    <button
                      type="button"
                      aria-label={`Lane „${lane.name}“ bearbeiten`}
                      onClick={() => setEditingLane(lane.id)}
                      className="ml-auto flex h-9 w-9 flex-none cursor-pointer items-center justify-center text-muted-foreground hover:bg-[var(--ui-quiet-hover)] hover:text-foreground focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
                    >
                      <PencilIcon />
                    </button>
                  </div>
                )}
                {cards.map((task) => (
                  <div key={task.id} className="flex flex-col gap-2.5">
                    {isTarget && dropTarget?.beforeId === task.id ? <DropMarker /> : null}
                    <TaskCard
                      task={task}
                      label={labelOf(task)}
                      people={people}
                      today={today}
                      dragging={dragId === task.id}
                      onToggle={() => void toggleTask(task)}
                      onOpen={() => setDialog({ kind: "view", taskId: task.id })}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData("text/plain", task.id);
                        setDragId(task.id);
                      }}
                      onDragEnd={endDrag}
                      onDragOver={(event) => onCardDragOver(lane.id, task, event)}
                    />
                  </div>
                ))}
                {isTarget && dropTarget?.beforeId === null ? <DropMarker /> : null}
                {cards.length === 0 && !isTarget ? (
                  <p className="m-0 border border-dashed border-border px-3 py-6 text-center text-[15px] leading-5 text-muted-foreground">
                    {filter ? "Keine Karten dieses Projekts" : "Karten hierher ziehen"}
                  </p>
                ) : null}
              </section>
            );
          })}
        </div>
      </div>

      {dialog?.kind === "new" || dialogTask ? (
        <TaskDialog
          key={dialog?.kind === "new" ? "new" : dialogTask!.id}
          mode={dialog?.kind === "new" ? { kind: "new" } : { kind: "view", task: dialogTask! }}
          projects={realProjects}
          colorOf={colorOf}
          laneName={laneName}
          people={people}
          me={me}
          defaultProjectId={filter && realProjects.some((project) => project.id === filter) ? filter : null}
          onClose={() => setDialog(null)}
          onCreate={createTask}
          onSave={saveTask}
          onDelete={deleteTask}
        />
      ) : null}

      {showProjects ? (
        <ProjectsDialog
          projects={realProjects}
          colorOf={colorOf}
          taskCount={(projectId) => data.tasks.filter((task) => task.projectId === projectId).length}
          nextColor={nextProjectColor(realProjects)}
          onClose={() => setShowProjects(false)}
          onCreate={createProject}
          onColor={(project, color) => void setProjectColor(project, color)}
          onDelete={deleteProject}
        />
      ) : null}

      <Dialog
        open={!!removingLane}
        title={removingLane ? `„${removingLane.name}“ entfernen?` : ""}
        text={(() => {
          if (!removingLane) return "";
          const index = lanes.findIndex((lane) => lane.id === removingLane.id);
          const target = lanes[index > 0 ? index - 1 : index + 1];
          const count = data.tasks.filter((task) => laneOf(task) === removingLane.id && isMovable(task)).length;
          return count && target
            ? `${count === 1 ? "Die Karte wandert" : `Die ${count} Karten wandern`} nach „${target.name}“.`
            : "Die Lane ist leer.";
        })()}
        tone="danger"
        confirmLabel="Entfernen"
        onCancel={() => setRemovingLane(null)}
        onConfirm={() => removingLane && void removeLane(removingLane)}
      />
    </div>
  );
}
