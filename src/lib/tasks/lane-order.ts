// Reihenfolge und Zuordnung der Lanes — rein, damit Tests sie ohne Datenbank
// prüfen. Positionen sind Kommazahlen: eine Karte zwischen zwei andere zu
// ziehen schreibt nur die eine Karte.
import type { ProjectColor, Task, TaskLane, TaskProject } from "./types";
import { PROJECT_COLORS } from "./types";

/** Die Standard-Lanes einer neuen Liste. */
export const DEFAULT_LANES = [
  { name: "Neu", isDone: false },
  { name: "In Arbeit", isDone: false },
  { name: "Erledigt", isDone: true },
] as const;

/** Position zwischen zwei Nachbarn; fehlt einer, davor bzw. dahinter. */
export const positionBetween = (before: number | null, after: number | null) => {
  if (before !== null && after !== null) return (before + after) / 2;
  if (before !== null) return before + 1;
  if (after !== null) return after - 1;
  return 0;
};

/**
 * Sortierschlüssel in der Lane. Ohne Position (ältere Wege) wie die Migration:
 * die neueste zuerst.
 */
export const laneOrderKey = (task: Pick<Task, "lanePosition" | "createdAt">) =>
  task.lanePosition ?? -Date.parse(task.createdAt) / 1000;

export const sortLaneTasks = <T extends Pick<Task, "lanePosition" | "createdAt">>(tasks: T[]) =>
  [...tasks].sort((a, b) => laneOrderKey(a) - laneOrderKey(b));

export const sortLanes = (lanes: TaskLane[]) =>
  [...lanes].sort((a, b) => a.position - b.position);

/** Die Lane, in die neue Aufgaben kommen: die erste, die nicht abhakt. */
export const firstOpenLane = (lanes: TaskLane[]) => {
  const sorted = sortLanes(lanes);
  return sorted.find((lane) => !lane.isDone) ?? sorted[0] ?? null;
};

/** Die Lane, in die das Häkchen schiebt — oder null, wenn es keine gibt. */
export const firstDoneLane = (lanes: TaskLane[]) =>
  sortLanes(lanes).find((lane) => lane.isDone) ?? null;

/**
 * In welcher Lane die Aufgabe steht. Fehlt ihre Lane (gelöscht, ältere
 * Aufgabe, eingeblendet aus einem anderen Bereich): erledigte in die
 * Erledigt-Lane, sonst in die erste.
 */
export const resolveLaneId = (
  task: Pick<Task, "laneId" | "doneAt">,
  lanes: TaskLane[],
): string | null => {
  if (task.laneId && lanes.some((lane) => lane.id === task.laneId)) return task.laneId;
  if (task.doneAt) return (firstDoneLane(lanes) ?? firstOpenLane(lanes))?.id ?? null;
  return firstOpenLane(lanes)?.id ?? null;
};

/**
 * Eine Aufgabe aus einem anderen Bereich in der persönlichen Liste: in die
 * Lane gleichen Namens, sonst nach erledigt oder offen.
 */
export const laneForForeignTask = (
  task: { doneAt: string | null; laneName: string | null },
  lanes: TaskLane[],
) => {
  const name = task.laneName?.trim().toLowerCase();
  const match = name
    ? sortLanes(lanes).find(
        (lane) => lane.name.trim().toLowerCase() === name && lane.isDone === !!task.doneAt,
      )
    : null;
  return match?.id ?? resolveLaneId({ laneId: null, doneAt: task.doneAt }, lanes);
};

/** Farbe eines Projekts; ohne gespeicherte reihum nach der Reihenfolge. */
export const projectColor = (project: TaskProject, projects: TaskProject[]): ProjectColor => {
  if (project.color) return project.color;
  const index = Math.max(0, projects.findIndex((entry) => entry.id === project.id));
  return PROJECT_COLORS[index % PROJECT_COLORS.length];
};

/** Die Farbe für ein neues Projekt: die am seltensten benutzte, bei Gleichstand die erste. */
export const nextProjectColor = (projects: Pick<TaskProject, "color">[]): ProjectColor => {
  const counts = PROJECT_COLORS.map(
    (color) => projects.filter((project) => project.color === color).length,
  );
  return PROJECT_COLORS[counts.indexOf(Math.min(...counts))];
};
