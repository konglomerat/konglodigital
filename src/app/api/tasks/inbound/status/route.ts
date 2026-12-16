// Gmail-Add-on: Gibt es zu dieser Mail schon Aufgaben? Nur solche aus Listen,
// die die Person sehen darf, oder die ihr zugewiesen sind.
import type { NextRequest } from "next/server";

import { errorResponse } from "@/app/api/admin/applications/auth";
import { boardLabel, resolveBoard } from "@/lib/tasks/boards";
import {
  authorizeInbound,
  inboundError,
  inboundJson,
  normalizeMessageId,
} from "@/lib/tasks/inbound";
import { listTasksByMessageId } from "@/lib/tasks/store";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const auth = await authorizeInbound(request, params.get("actorEmail"));
  if ("response" in auth) return auth.response;
  const messageId = normalizeMessageId(params.get("messageId"));
  if (!messageId) return inboundError("messageId fehlt.", 400);
  try {
    const names = new Map(auth.people.map((person) => [person.id, person.name]));
    const tasks = (await listTasksByMessageId(messageId))
      .filter(
        (task) =>
          resolveBoard(auth.access, auth.person.id, task.board) ||
          task.assignees?.includes(auth.person.id),
      )
      .map((task) => ({
        id: task.id,
        board: boardLabel(task.board),
        project: task.projectName,
        title: task.title,
        dueDate: task.dueDate,
        done: !!task.doneAt,
        doneBy: task.doneBy ? (names.get(task.doneBy) ?? null) : null,
        assignees: (task.assignees ?? []).map((id) => names.get(id) ?? "?"),
      }));
    return inboundJson({ tasks });
  } catch (error) {
    return errorResponse(error, "Stand konnte nicht geladen werden.");
  }
}
