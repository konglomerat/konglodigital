// Persönliche Liste: ein eigenes Board je Person (user:<id>) mit dem Projekt
// „Eingang“, dazu eingeblendet alle Aufgaben aus anderen Boards, denen die
// Person zugewiesen ist („Mir zugewiesen“). Die bleiben in ihrem Board und
// werden nur hier gezeigt.
import "server-only";

import { boardLabel } from "./boards";
import { laneForForeignTask } from "./lane-order";
import { ensureProject, listAssignedTasks } from "./store";
import type { Task, TaskBoardData } from "./types";

export const PERSONAL_INBOX = "Eingang";
export const ASSIGNED_PROJECT_ID = "assigned";

/** Legt „Eingang“ an, falls die persönliche Liste noch leer ist. */
export const ensurePersonalBoard = (boardKey: string) => ensureProject(boardKey, PERSONAL_INBOX);

export const withAssignedTasks = async (
  boardKey: string,
  userId: string,
  data: TaskBoardData,
): Promise<TaskBoardData> => {
  const assigned = (await listAssignedTasks(userId)).filter((task) => task.board !== boardKey);
  if (!assigned.length) return data;
  const tasks: Task[] = assigned.map((task) => ({
    id: task.id,
    projectId: ASSIGNED_PROJECT_ID,
    title: task.title,
    dueDate: task.dueDate,
    priority: task.priority,
    doneAt: task.doneAt,
    createdAt: task.createdAt,
    // In die Lane gleichen Namens der persönlichen Liste; die eigene Lane
    // gehört zu einer anderen Liste.
    laneId: laneForForeignTask(task, data.lanes),
    lanePosition: null,
    createdBy: task.createdBy,
    notes: task.notes,
    source: task.source,
    assignees: task.assignees,
    origin: `${boardLabel(task.board)} · ${task.projectName}`,
  }));
  return {
    ...data,
    projects: [
      ...data.projects,
      { id: ASSIGNED_PROJECT_ID, board: boardKey, name: "Mir zugewiesen", position: 999, virtual: true },
    ],
    tasks: [...data.tasks, ...tasks],
  };
};
