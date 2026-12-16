// Gmail-Add-on: eine Mail als Aufgabe anlegen. Siehe src/lib/tasks/inbound.ts.
import type { NextRequest } from "next/server";

import { errorResponse } from "@/app/api/admin/applications/auth";
import { PERSONAL_BOARD, isPersonalBoardKey, resolveBoard } from "@/lib/tasks/boards";
import {
  authorizeInbound,
  inboundError,
  inboundJson,
  normalizeMessageId,
  tasksPageUrl,
} from "@/lib/tasks/inbound";
import { findPersonByEmail } from "@/lib/tasks/people";
import { ensurePersonalBoard } from "@/lib/tasks/personal";
import { createTask, findProjectByName, findTaskByMessage, listProjects } from "@/lib/tasks/store";
import type { TaskPriority } from "@/lib/tasks/types";

export const runtime = "nodejs";

const PRIORITY_NAMES: Record<string, TaskPriority> = { hoch: 1, mittel: 2, niedrig: 3 };

const readPriority = (value: unknown): TaskPriority | null => {
  if (value === 1 || value === 2 || value === 3) return value;
  return typeof value === "string" ? (PRIORITY_NAMES[value.trim().toLowerCase()] ?? null) : null;
};

const readDueDate = (value: unknown) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;

const readText = (value: unknown, max: number) =>
  typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;

const readDate = (value: unknown) => {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const isUniqueViolation = (error: unknown) =>
  !!error && typeof error === "object" && "code" in error && error.code === "23505";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return inboundError("Ungültige Anfrage.", 400);
  const auth = await authorizeInbound(request, body.actorEmail);
  if ("response" in auth) return auth.response;

  const requestedBoard = typeof body.board === "string" ? body.board : "";
  const board = resolveBoard(auth.access, auth.person.id, requestedBoard);
  if (!board) return inboundError("Kein Zugriff auf diese Liste.", 403);

  const email = (body.email ?? {}) as Record<string, unknown>;
  const messageId = normalizeMessageId(email.messageId);
  const subject = readText(email.subject, 500);
  const title = readText(body.title, 500) ?? subject ?? "(ohne Betreff)";

  try {
    if (isPersonalBoardKey(board)) await ensurePersonalBoard(board);
    const projectName = readText(body.project, 200);
    const project =
      (projectName ? await findProjectByName(board, projectName) : null) ??
      (await listProjects(board))[0];
    if (!project) return inboundError("Die Liste hat noch kein Projekt.", 409);

    const url = tasksPageUrl(request, isPersonalBoardKey(board) ? PERSONAL_BOARD : board);
    if (messageId) {
      const existing = await findTaskByMessage(project.id, messageId);
      if (existing) return inboundJson({ task: existing, duplicate: true, url });
    }

    const emails = Array.isArray(body.assignees) ? body.assignees : [];
    const assignees: string[] = [];
    const unknownAssignees: string[] = [];
    for (const entry of emails) {
      if (typeof entry !== "string" || !entry.trim()) continue;
      const person = findPersonByEmail(auth.people, entry);
      if (person) assignees.push(person.id);
      else unknownAssignees.push(entry.trim());
    }

    try {
      const task = await createTask({
        projectId: project.id,
        title,
        dueDate: readDueDate(body.dueDate),
        priority: readPriority(body.priority),
        notes: readText(body.notes, 5000),
        assignees,
        createdBy: auth.person.id,
        source: {
          from: readText(email.from, 500),
          subject,
          snippet: readText(email.snippet, 1000),
          date: readDate(email.date),
          messageId,
        },
      });
      return inboundJson({ task, duplicate: false, url, unknownAssignees });
    } catch (error) {
      // Zwei Leute haben gleichzeitig geklickt: dann gibt es die Aufgabe jetzt.
      if (messageId && isUniqueViolation(error)) {
        const existing = await findTaskByMessage(project.id, messageId);
        if (existing) return inboundJson({ task: existing, duplicate: true, url });
      }
      throw error;
    }
  } catch (error) {
    return errorResponse(error, "Aufgabe konnte nicht angelegt werden.");
  }
}
