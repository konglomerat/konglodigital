// Welche Aufgabenlisten es gibt und wer sie sehen darf. Eine neue Liste für
// einen Bereich ist ein Eintrag hier — Tabelle, API und Leiste bleiben gleich.
// Bereiche mit Geltungsbereich bekämen z. B. `scope:<id>` mit
// can(access, "tasks.manage", { scope: id }).
//
// Dazu hat jede Person mit Verwaltungszugang eine persönliche Liste. Nach
// außen (Client, Add-on) heißt sie immer "personal"; gespeichert wird sie als
// `user:<userId>`. Welche Person das ist, kommt aus der echten Anmeldung, nie
// aus den Rechten — so sieht ein Admin in der Rechte-Vorschau nicht die Liste
// einer anderen Person.
import { hasVerwaltungAccess } from "@/app/[lang]/admin/ressorts";
import { type UserAccess, can } from "@/lib/access/access";

type AccessCheck = (access: UserAccess | null | undefined) => boolean;

export const PERSONAL_BOARD = "personal";

export const TASK_BOARDS: Record<string, AccessCheck> = {
  vorstand: (access) => can(access, "tasks.manage"),
  // Eine Liste für die ganze Buchhaltung — daher nur mit globalem Recht, nicht
  // für Personen, die nur einzelne Werkbereiche buchen.
  buchhaltung: (access) => can(access, "receipts.edit"),
};

export const BOARD_LABELS: Record<string, string> = {
  [PERSONAL_BOARD]: "Persönlich",
  vorstand: "Vorstand",
  buchhaltung: "Buchhaltung",
};

export const boardLabel = (board: string) =>
  BOARD_LABELS[board] ?? (isPersonalBoardKey(board) ? BOARD_LABELS[PERSONAL_BOARD] : board);

/** Gespeicherter Schlüssel der persönlichen Liste. */
export const personalBoardKey = (userId: string) => `user:${userId}`;

export const isPersonalBoardKey = (board: string) => board.startsWith("user:");

/**
 * Der gespeicherte Schlüssel zu einem Board, wie es der Client nennt — oder
 * null, wenn die Person es nicht sehen darf. `userId` ist die echte Anmeldung.
 */
export const resolveBoard = (
  access: UserAccess | null | undefined,
  userId: string,
  board: string | null | undefined,
): string | null => {
  if (!board) return null;
  if (board === PERSONAL_BOARD || isPersonalBoardKey(board)) {
    const own = personalBoardKey(userId);
    if (board !== PERSONAL_BOARD && board !== own) return null;
    return hasVerwaltungAccess(access) ? own : null;
  }
  return TASK_BOARDS[board]?.(access) ? board : null;
};

/** Die Boards, die der Nutzer sehen darf — persönlich zuerst. */
export const accessibleBoards = (access: UserAccess | null | undefined) => [
  ...(hasVerwaltungAccess(access) ? [PERSONAL_BOARD] : []),
  ...Object.keys(TASK_BOARDS).filter((board) => TASK_BOARDS[board](access)),
];

/** Nur die geteilten Boards — für Leisten, die an einem Bereich hängen. */
export const canAccessBoard = (access: UserAccess | null | undefined, board: string) =>
  TASK_BOARDS[board]?.(access) ?? false;
