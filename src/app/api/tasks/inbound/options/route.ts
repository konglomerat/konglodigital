// Gmail-Add-on: Auswahl für das Formular — Listen samt Projekten, die die
// Person sehen darf, und die Personen zum Zuweisen.
import type { NextRequest } from "next/server";

import { errorResponse } from "@/app/api/admin/applications/auth";
import {
  PERSONAL_BOARD,
  accessibleBoards,
  boardLabel,
  personalBoardKey,
} from "@/lib/tasks/boards";
import { authorizeInbound, inboundJson } from "@/lib/tasks/inbound";
import { ensurePersonalBoard } from "@/lib/tasks/personal";
import { listProjects } from "@/lib/tasks/store";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const auth = await authorizeInbound(request, request.nextUrl.searchParams.get("actorEmail"));
  if ("response" in auth) return auth.response;
  try {
    const boards = await Promise.all(
      accessibleBoards(auth.access).map(async (board) => {
        const key = board === PERSONAL_BOARD ? personalBoardKey(auth.person.id) : board;
        if (board === PERSONAL_BOARD) await ensurePersonalBoard(key);
        const projects = await listProjects(key);
        return { id: board, label: boardLabel(board), projects: projects.map((p) => p.name) };
      }),
    );
    return inboundJson({
      me: { email: auth.person.email, name: auth.person.name },
      boards,
      people: auth.people.map((person) => ({ email: person.email, name: person.name })),
    });
  } catch (error) {
    return errorResponse(error, "Auswahl konnte nicht geladen werden.");
  }
}
