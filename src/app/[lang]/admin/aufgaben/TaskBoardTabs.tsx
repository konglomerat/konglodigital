"use client";

// Reiter im Aufgabenbereich, je Liste eine Lanes-Ansicht. Alle Listen laden beim Öffnen einmal und bleiben
// stehen; ein Reiterwechsel blendet nur um und ändert ?board= per
// history.pushState (ohne Server-Anfrage, Zurück-Taste geht trotzdem). Beim
// Zurückkehren auf einen Reiter frischt die Liste im Hintergrund auf.
import { useSearchParams } from "next/navigation";

import { cn } from "@/components/knglmrt/FieldShell";
import TaskLanes from "@/components/tasks/TaskLanes";

export default function TaskBoardTabs({
  boards,
  initial,
  basePath,
}: {
  boards: { id: string; label: string }[];
  initial: string;
  basePath: string;
}) {
  const searchParams = useSearchParams();
  const requested = searchParams.get("board");
  const active = boards.some((board) => board.id === requested) ? requested! : initial;
  const hrefFor = (board: string) => `${basePath}?board=${encodeURIComponent(board)}`;

  return (
    <>
      <nav aria-label="Aufgabenlisten" className="flex flex-wrap gap-1.5 border-b border-black">
        {boards.map((board) => (
          <a
            key={board.id}
            href={hrefFor(board.id)}
            aria-current={board.id === active ? "page" : undefined}
            onClick={(event) => {
              // Neuer Tab/Fenster wie gewohnt, sonst nur umblenden.
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
              event.preventDefault();
              if (board.id !== active) window.history.pushState(null, "", hrefFor(board.id));
            }}
            className={cn(
              "-mb-px border border-b-0 px-4 py-2 text-[length:var(--ui-size-nav)] leading-6",
              board.id === active
                ? "border-black bg-white font-bold text-black"
                : "border-transparent text-[#6b727c] hover:text-[var(--knglmrt-pink-100)]",
            )}
          >
            {board.label}
          </a>
        ))}
      </nav>
      {boards.map((board) => (
        <div key={board.id} hidden={board.id !== active}>
          <TaskLanes board={board.id} active={board.id === active} />
        </div>
      ))}
    </>
  );
}
