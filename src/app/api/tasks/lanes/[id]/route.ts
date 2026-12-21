import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { deleteLane, getLane, updateLane } from "@/lib/tasks/lanes";

import { authorizeBoard, errorResponse } from "../../auth";

export const runtime = "nodejs";

type Context = { params: Promise<{ id: string }> };

/** Umbenennen und festlegen, ob die Lane abhakt. */
export async function PATCH(request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const lane = await getLane(id);
    const auth = await authorizeBoard(request, lane?.board);
    if ("response" in auth) return auth.response;
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const change: { name?: string; isDone?: boolean } = {};
    if (typeof body?.name === "string") {
      const name = body.name.trim();
      if (!name) return NextResponse.json({ error: "Name fehlt." }, { status: 400 });
      change.name = name;
    }
    if (typeof body?.isDone === "boolean") change.isDone = body.isDone;
    if (!Object.keys(change).length) {
      return NextResponse.json({ error: "Nichts zu ändern." }, { status: 400 });
    }
    return NextResponse.json({ lane: await updateLane(lane!, change, auth.userId) });
  } catch (error) {
    return errorResponse(error, "Lane konnte nicht gespeichert werden.");
  }
}

/** Entfernt die Lane; ihre Aufgaben wandern in die Lane daneben. */
export async function DELETE(request: NextRequest, { params }: Context) {
  const { id } = await params;
  try {
    const lane = await getLane(id);
    const auth = await authorizeBoard(request, lane?.board);
    if ("response" in auth) return auth.response;
    const target = await deleteLane(lane!, auth.userId);
    if (!target) {
      return NextResponse.json({ error: "Die letzte Lane bleibt." }, { status: 409 });
    }
    return NextResponse.json({ ok: true, movedTo: target.id });
  } catch (error) {
    return errorResponse(error, "Lane konnte nicht entfernt werden.");
  }
}
