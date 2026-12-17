import type { Metadata } from "next";

import { localizePathname } from "@/i18n/config";
import { getRequestLocale } from "@/i18n/server";
import { getServerAccess } from "@/lib/server-session";
import { accessibleBoards, boardLabel } from "@/lib/tasks/boards";

import AccessGuard from "../AccessGuard";
import RessortPage from "../RessortPage";
import { getRessort } from "../ressorts";

import TaskBoardTabs from "./TaskBoardTabs";

export const metadata: Metadata = {
  title: "Aufgaben",
};

// Alle Aufgabenlisten an einer Stelle: ein Reiter je Liste, die die Person
// sehen darf. „Persönlich“ hat jede Person mit Verwaltungszugang; darunter
// stehen auch die Aufgaben, die ihr aus anderen Listen zugewiesen sind.
export default async function AufgabenPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ressort = getRessort("aufgaben");
  const [access, locale, params] = await Promise.all([
    getServerAccess(),
    getRequestLocale(),
    searchParams,
  ]);
  const boards = accessibleBoards(access);
  const requested = typeof params.board === "string" ? params.board : null;
  const board = requested && boards.includes(requested) ? requested : boards[0];

  return (
    <AccessGuard check={ressort.canOpen}>
      <RessortPage title="Aufgaben" subTitle="Persönliche Aufgaben und die Listen deiner Bereiche.">
        {board ? (
          <TaskBoardTabs
            boards={boards.map((entry) => ({ id: entry, label: boardLabel(entry) }))}
            initial={board}
            basePath={localizePathname(ressort.href, locale)}
          />
        ) : null}
      </RessortPage>
    </AccessGuard>
  );
}
