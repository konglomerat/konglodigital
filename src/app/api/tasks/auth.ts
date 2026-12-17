import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { getRouteAccess } from "@/lib/access/server";
import { resolveBoard } from "@/lib/tasks/boards";
import { getTaskBoard, isTaskAssignee } from "@/lib/tasks/store";

export { errorResponse } from "@/app/api/admin/applications/auth";

type RouteAccess = Awaited<ReturnType<typeof getRouteAccess>>["access"];

/**
 * Darf der angemeldete Nutzer dieses Board bearbeiten? Liefert seine ID und
 * den gespeicherten Schlüssel des Boards ("personal" → "user:<id>") — oder
 * die Fehlerantwort. Ein unbekanntes Board ist wie fehlender Zugriff.
 */
export const authorizeBoard = async (
  request: NextRequest,
  board: string | null | undefined,
): Promise<{ userId: string; board: string; access: RouteAccess } | { response: NextResponse }> => {
  const { user, access } = await getRouteAccess(request);
  if (!user) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const resolved = resolveBoard(access, user.id, board);
  if (!resolved) {
    return { response: NextResponse.json({ error: "Kein Zugriff" }, { status: 403 }) };
  }
  return { userId: user.id, board: resolved, access };
};

/**
 * Darf der Nutzer diese Aufgabe sehen und abhaken? Ja mit Recht aufs Board —
 * oder wenn sie ihm zugewiesen ist. `boardAccess` sagt, welches von beiden.
 */
export const authorizeTask = async (
  request: NextRequest,
  taskId: string,
): Promise<
  | { userId: string; access: RouteAccess; boardAccess: boolean }
  | { response: NextResponse }
> => {
  const { user, access } = await getRouteAccess(request);
  if (!user) {
    return { response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  const board = await getTaskBoard(taskId);
  if (board && resolveBoard(access, user.id, board)) {
    return { userId: user.id, access, boardAccess: true };
  }
  if (board && (await isTaskAssignee(taskId, user.id))) {
    return { userId: user.id, access, boardAccess: false };
  }
  return { response: NextResponse.json({ error: "Kein Zugriff" }, { status: 403 }) };
};
