import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { deleteProject, getProject, updateProject } from "@/lib/tasks/store";
import { type ProjectColor, isProjectColor } from "@/lib/tasks/types";

import { authorizeBoard, errorResponse } from "../../auth";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/** Umbenennen oder die Farbe des Labels ändern. */
export async function PATCH(request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const project = await getProject(id);
    const auth = await authorizeBoard(request, project?.board);
    if ("response" in auth) return auth.response;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const change: { name?: string; color?: ProjectColor } = {};
    if (typeof body?.name === "string") {
      const name = body.name.trim();
      if (!name) return NextResponse.json({ error: "Name fehlt." }, { status: 400 });
      change.name = name;
    }
    if (body && "color" in body) {
      if (!isProjectColor(body.color)) {
        return NextResponse.json({ error: "Unbekannte Farbe." }, { status: 400 });
      }
      change.color = body.color;
    }
    if (!Object.keys(change).length) {
      return NextResponse.json({ error: "Nichts zu ändern." }, { status: 400 });
    }
    return NextResponse.json({ project: await updateProject(id, change) });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "23505") {
      return NextResponse.json({ error: "Das Projekt gibt es schon." }, { status: 409 });
    }
    return errorResponse(error, "Projekt konnte nicht gespeichert werden.");
  }
}

export async function DELETE(request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const project = await getProject(id);
    const auth = await authorizeBoard(request, project?.board);
    if ("response" in auth) return auth.response;
    await deleteProject(id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error, "Projekt konnte nicht gelöscht werden.");
  }
}
