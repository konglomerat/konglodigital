import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { readAssignees } from "@/lib/tasks/people";
import { deleteTask, setTaskAssignees, setTaskDone } from "@/lib/tasks/store";

import { authorizeTask, errorResponse } from "../auth";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/**
 * `done` dürfen alle mit Recht aufs Board und die zuständigen Personen;
 * `assignees` (ersetzt die Liste) nur mit Recht aufs Board.
 */
export async function PATCH(request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const auth = await authorizeTask(request, id);
    if ("response" in auth) return auth.response;
    const body = (await request.json().catch(() => ({}))) as {
      done?: unknown;
      assignees?: unknown;
    };
    if (typeof body.done !== "boolean" && !Array.isArray(body.assignees)) {
      return NextResponse.json({ error: "done oder assignees fehlt." }, { status: 400 });
    }
    let task = null;
    if (Array.isArray(body.assignees)) {
      if (!auth.boardAccess) {
        return NextResponse.json({ error: "Kein Zugriff" }, { status: 403 });
      }
      task = await setTaskAssignees(id, await readAssignees(body.assignees), auth.userId);
    }
    if (typeof body.done === "boolean") {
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
