import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { createLane } from "@/lib/tasks/lanes";

import { authorizeBoard, errorResponse } from "../auth";

export const runtime = "nodejs";

/** Neue Lane ganz rechts in der Liste. */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const board = typeof body?.board === "string" ? body.board : null;
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const auth = await authorizeBoard(request, board);
  if ("response" in auth) return auth.response;
  if (!name) {
    return NextResponse.json({ error: "Name fehlt." }, { status: 400 });
  }
  try {
    return NextResponse.json({ lane: await createLane(auth.board, name) });
  } catch (error) {
    return errorResponse(error, "Lane konnte nicht angelegt werden.");
  }
}
