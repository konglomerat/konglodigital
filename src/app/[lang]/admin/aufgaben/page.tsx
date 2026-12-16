import type { Metadata } from "next";
import Link from "next/link";

import { cn } from "@/components/knglmrt/FieldShell";
import TaskRail from "@/components/tasks/TaskRail";
import { localizePathname } from "@/i18n/config";
import { getRequestLocale } from "@/i18n/server";
import { getServerAccess } from "@/lib/server-session";
import { accessibleBoards, boardLabel } from "@/lib/tasks/boards";

import AccessGuard from "../AccessGuard";
import RessortPage from "../RessortPage";
import { getRessort } from "../ressorts";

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
        <nav aria-label="Aufgabenlisten" className="flex flex-wrap gap-1.5 border-b border-black">
          {boards.map((entry) => (
            <Link
              key={entry}
              href={`${localizePathname(ressort.href, locale)}?board=${encodeURIComponent(entry)}`}
              aria-current={entry === board ? "page" : undefined}
              className={cn(
                "-mb-px border border-b-0 px-4 py-2 text-[15px] leading-5",
                entry === board
                  ? "border-black bg-white font-bold text-black"
                  : "border-transparent text-[#6b727c] hover:text-[var(--knglmrt-pink-100)]",
              )}
            >
              {boardLabel(entry)}
            </Link>
          ))}
        </nav>
        {board ? <TaskRail key={board} board={board} variant="page" /> : null}
      </RessortPage>
    </AccessGuard>
  );
}
