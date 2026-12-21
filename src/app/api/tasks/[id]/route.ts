import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { readAssignees } from "@/lib/tasks/people";
import {
  type TaskChange,
  deleteTask,
  getProject,
  getTaskBoard,
  moveTask,
  setTaskAssignees,
  setTaskDone,
  updateTask,
} from "@/lib/tasks/store";
import type { Task } from "@/lib/tasks/types";

import { authorizeTask, errorResponse } from "../auth";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

const readDueDate = (value: unknown) =>
  value === null
    ? null
    : typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? value
      : undefined;

const readPriority = (value: unknown) =>
  value === null || value === 1 || value === 2 || value === 3 ? value : undefined;

/** Titel, Notiz, Datum, Priorität, Projekt — nur, was im Body steht. */
const readChange = (body: Record<string, unknown>): TaskChange | { error: string } => {
  const change: TaskChange = {};
  if ("title" in body) {
    const title = typeof body.title === "string" ? body.title.trim() : "";
    if (!title) return { error: "Der Titel fehlt." };
    change.title = title;
  }
  if ("notes" in body) {
    change.notes = typeof body.notes === "string" ? body.notes.trim() || null : null;
  }
  if ("dueDate" in body) {
    const dueDate = readDueDate(body.dueDate);
    if (dueDate === undefined) return { error: "Das Datum ist ungültig." };
    change.dueDate = dueDate;
  }
  if ("priority" in body) {
    const priority = readPriority(body.priority);
    if (priority === undefined) return { error: "Die Priorität ist ungültig." };
    change.priority = priority;
  }
  if ("projectId" in body) {
    if (typeof body.projectId !== "string" || !body.projectId) return { error: "Projekt fehlt." };
    change.projectId = body.projectId;
  }
  return change;
};

/**
 * `done` dürfen alle mit Recht aufs Board und die zuständigen Personen.
 * Alles andere nur mit Recht aufs Board: `assignees` (ersetzt die Liste),
 * `laneId` mit `position` (Ziehen in eine Lane derselben Liste) und die
 * Felder Titel, Notiz, Datum, Priorität und Projekt.
 */
export async function PATCH(request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const auth = await authorizeTask(request, id);
    if ("response" in auth) return auth.response;
    const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const change = readChange(body);
    if ("error" in change) return NextResponse.json({ error: change.error }, { status: 400 });
    const hasChange = Object.keys(change).length > 0;
    const hasMove = typeof body.laneId === "string";
    if (typeof body.done !== "boolean" && !Array.isArray(body.assignees) && !hasChange && !hasMove) {
      return NextResponse.json({ error: "Nichts zu ändern." }, { status: 400 });
    }
    if ((Array.isArray(body.assignees) || hasChange || hasMove) && !auth.boardAccess) {
      return NextResponse.json({ error: "Kein Zugriff" }, { status: 403 });
    }

    let task: Task | null = null;
    if (change.projectId) {
      const [project, board] = await Promise.all([getProject(change.projectId), getTaskBoard(id)]);
      if (!project || project.board !== board) {
        return NextResponse.json({ error: "Das Projekt gehört zu einer anderen Liste." }, { status: 400 });
      }
    }
    if (hasChange) task = await updateTask(id, change);
    if (Array.isArray(body.assignees)) {
      task = await setTaskAssignees(id, await readAssignees(body.assignees), auth.userId);
    }
    if (hasMove) {
      const position = Number(body.position);
      if (!Number.isFinite(position)) {
        return NextResponse.json({ error: "Position fehlt." }, { status: 400 });
      }
      task = await moveTask(id, body.laneId as string, position, auth.userId);
      if (!task) {
        return NextResponse.json({ error: "Die Lane gehört zu einer anderen Liste." }, { status: 400 });
      }
    } else if (typeof body.done === "boolean") {
      task = await setTaskDone(id, body.done, auth.userId);
    }
    return NextResponse.json({ task });
  } catch (error) {
    return errorResponse(error, "Aufgabe konnte nicht gespeichert werden.");
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const auth = await authorizeTask(request, id);
    if ("response" in auth) return auth.response;
    if (!auth.boardAccess) {
      return NextResponse.json({ error: "Kein Zugriff" }, { status: 403 });
    }
    await deleteTask(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "Aufgabe konnte nicht entfernt werden.");
  }
}
