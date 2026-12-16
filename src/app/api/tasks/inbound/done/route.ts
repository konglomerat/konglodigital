// Gmail-Add-on: Aufgabe abhaken (oder wieder öffnen). Darf, wer die Liste
// sehen darf oder der Aufgabe zugewiesen ist.
import type { NextRequest } from "next/server";

import { errorResponse } from "@/app/api/admin/applications/auth";
import { resolveBoard } from "@/lib/tasks/boards";
import { authorizeInbound, inboundError, inboundJson } from "@/lib/tasks/inbound";
import { getTaskBoard, isTaskAssignee, setTaskDone } from "@/lib/tasks/store";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return inboundError("Ungültige Anfrage.", 400);
  const auth = await authorizeInbound(request, body.actorEmail);
  if ("response" in auth) return auth.response;
  const taskId = typeof body.taskId === "string" ? body.taskId : "";
  if (!taskId) return inboundError("taskId fehlt.", 400);
  try {
    const board = await getTaskBoard(taskId);
    const allowed =
      !!board &&
      (!!resolveBoard(auth.access, auth.person.id, board) ||
        (await isTaskAssignee(taskId, auth.person.id)));
    if (!allowed) return inboundError("Kein Zugriff", 403);
    const task = await setTaskDone(taskId, body.done !== false, auth.person.id);
    return inboundJson({ task });
  } catch (error) {
    return errorResponse(error, "Aufgabe konnte nicht gespeichert werden.");
  }
}
