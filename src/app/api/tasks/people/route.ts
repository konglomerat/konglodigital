import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { PERSONAL_BOARD } from "@/lib/tasks/boards";
import { listTaskPeople } from "@/lib/tasks/people";

import { authorizeBoard, errorResponse } from "../auth";

export const runtime = "nodejs";

/** Personen zum Zuweisen. Sehen darf die Liste, wer eine persönliche Liste hat. */
export async function GET(request: NextRequest) {
  const auth = await authorizeBoard(request, PERSONAL_BOARD);
  if ("response" in auth) return auth.response;
  try {
    return NextResponse.json({ people: await listTaskPeople(), me: auth.userId });
  } catch (error) {
    return errorResponse(error, "Personen konnten nicht geladen werden.");
  }
}
