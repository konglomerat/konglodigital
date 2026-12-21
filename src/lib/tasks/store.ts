// Aufgabenlisten — Lesen und Schreiben von task_projects, tasks und
// task_assignees. Nur mit dem Service-Role-Client; das Board prüft die API
// vorher (src/lib/tasks/boards.ts).
import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { firstDoneLane, firstOpenLane, nextProjectColor } from "./lane-order";
import { ensureLanes, getLane, laneEdgePosition } from "./lanes";
import { isProjectColor } from "./types";
import type {
  ProjectColor,
  Task,
  TaskBoardData,
  TaskEmailSource,
  TaskPriority,
  TaskProject,
} from "./types";

type Row = Record<string, unknown>;

const mapProject = (row: Row): TaskProject => ({
  id: String(row.id),
  board: String(row.board),
  name: String(row.name),
  position: Number(row.position ?? 0),
  color: isProjectColor(row.color) ? row.color : null,
});

const text = (value: unknown) => (typeof value === "string" && value ? value : null);

const mapSource = (row: Row): TaskEmailSource | null =>
  row.source_kind === "email"
    ? {
        from: text(row.source_from),
        subject: text(row.source_subject),
        snippet: text(row.source_snippet),
        date: text(row.source_date),
        messageId: text(row.source_message_id),
      }
    : null;

const mapTask = (row: Row): Task => ({
  id: String(row.id),
  projectId: String(row.project_id),
  title: String(row.title),
  dueDate: (row.due_date as string | null) ?? null,
  priority: (row.priority as TaskPriority | null) ?? null,
  doneAt: (row.done_at as string | null) ?? null,
  createdAt: String(row.created_at),
  laneId: text(row.lane_id),
  lanePosition: row.lane_position === null || row.lane_position === undefined
    ? null
    : Number(row.lane_position),
  createdBy: text(row.created_by),
  notes: text(row.notes),
  source: mapSource(row),
  assignees: ((row.task_assignees as Row[] | null) ?? []).map((entry) => String(entry.user_id)),
});

const TASK_COLUMNS =
  "id, project_id, title, due_date, priority, done_at, created_at, created_by, notes, " +
  "lane_id, lane_position, " +
  "source_kind, source_from, source_subject, source_snippet, source_date, source_message_id, " +
  "task_assignees(user_id)";

const PROJECT_COLUMNS = "id, board, name, position, color";

export const listBoard = async (board: string): Promise<TaskBoardData> => {
  // Projekte samt Aufgaben in einer Abfrage, die Lanes daneben.
  const lanesRequest = ensureLanes(board);
  const { data, error } = await createSupabaseAdminClient()
    .from("task_projects")
    .select(`${PROJECT_COLUMNS}, tasks(${TASK_COLUMNS})`)
    .eq("board", board)
    .order("position")
    .order("created_at")
    .order("created_at", { referencedTable: "tasks", ascending: false });
  if (error) throw error;
  const rows = (data ?? []) as unknown as (Row & { tasks: Row[] })[];
  return {
    lanes: await lanesRequest,
    projects: rows.map(mapProject),
    tasks: rows.flatMap((row) => row.tasks.map(mapTask)),
  };
};

export const getProject = async (id: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("task_projects")
    .select(PROJECT_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? mapProject(data) : null;
};

/** Ein Projekt eines Boards über seinen Namen, z. B. „Mitgliederverwaltung“. */
export const findProjectByName = async (board: string, name: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("task_projects")
    .select(PROJECT_COLUMNS)
    .eq("board", board)
    .eq("name", name)
    .maybeSingle();
  if (error) throw error;
  return data ? mapProject(data) : null;
};

/** Die Projekte eines Boards, ohne Aufgaben — z. B. für die Auswahl im Add-on. */
export const listProjects = async (board: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("task_projects")
    .select(PROJECT_COLUMNS)
    .eq("board", board)
    .order("position")
    .order("created_at");
  if (error) throw error;
  return (data ?? []).map(mapProject);
};

/** Das Board einer Aufgabe — für die Rechteprüfung vor Änderungen. */
export const getTaskBoard = async (taskId: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("tasks")
    .select("task_projects(board)")
    .eq("id", taskId)
    .maybeSingle();
  if (error) throw error;
  const project = (data as { task_projects?: { board?: string } | null } | null)
    ?.task_projects;
  return project?.board ?? null;
};

/** Ist die Person der Aufgabe zugewiesen? Dann darf sie sie abhaken. */
export const isTaskAssignee = async (taskId: string, userId: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("task_assignees")
    .select("task_id")
    .eq("task_id", taskId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return !!data;
};

// Neue Projekte haben position 0 und stehen per created_at hinter den alten.
// Ohne Farbe bekommen sie die am seltensten benutzte.
export const createProject = async (board: string, name: string, color?: ProjectColor | null) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("task_projects")
    .insert({ board, name, color: color ?? nextProjectColor(await listProjects(board)) })
    .select(PROJECT_COLUMNS)
    .single();
  if (error) throw error;
  return mapProject(data);
};

export const updateProject = async (
  id: string,
  change: { name?: string; color?: ProjectColor },
) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("task_projects")
    .update(change)
    .eq("id", id)
    .select(PROJECT_COLUMNS)
    .single();
  if (error) throw error;
  return mapProject(data);
};

/** Das Projekt per Name; legt es an, wenn es fehlt (z. B. „Eingang“ der persönlichen Liste). */
export const ensureProject = async (board: string, name: string) => {
  const existing = await findProjectByName(board, name);
  if (existing) return existing;
  try {
    return await createProject(board, name);
  } catch (error) {
    // Gleichzeitig angelegt: dann gibt es es jetzt.
    const again = await findProjectByName(board, name);
    if (again) return again;
    throw error;
  }
};

const getTask = async (id: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("tasks")
    .select(TASK_COLUMNS)
    .eq("id", id)
    .single();
  if (error) throw error;
  return mapTask(data as unknown as Row);
};

export type NewTask = {
  projectId: string;
  title: string;
  dueDate: string | null;
  priority: TaskPriority | null;
  createdBy: string;
  notes?: string | null;
  source?: TaskEmailSource | null;
  assignees?: string[];
};

/** Neue Aufgaben kommen oben in die erste Lane, die nicht abhakt. */
export const createTask = async (input: NewTask) => {
  const project = await getProject(input.projectId);
  const lane = project ? firstOpenLane(await ensureLanes(project.board)) : null;
  const { data, error } = await createSupabaseAdminClient()
    .from("tasks")
    .insert({
      project_id: input.projectId,
      lane_id: lane?.id ?? null,
      lane_position: lane ? await laneEdgePosition(lane.id, "top") : null,
      title: input.title,
      due_date: input.dueDate,
      priority: input.priority,
      created_by: input.createdBy,
      notes: input.notes || null,
      ...(input.source
        ? {
            source_kind: "email",
            source_from: input.source.from,
            source_subject: input.source.subject,
            source_snippet: input.source.snippet,
            source_date: input.source.date,
            source_message_id: input.source.messageId,
          }
        : {}),
    })
    .select("id")
    .single();
  if (error) throw error;
  const id = String((data as Row).id);
  if (input.assignees?.length) {
    await setTaskAssignees(id, input.assignees, input.createdBy);
  }
  return getTask(id);
};

/** Ersetzt die zuständigen Personen einer Aufgabe komplett. */
export const setTaskAssignees = async (taskId: string, userIds: string[], actor: string) => {
  const client = createSupabaseAdminClient();
  const wanted = [...new Set(userIds)];
  const { data, error } = await client
    .from("task_assignees")
    .select("user_id")
    .eq("task_id", taskId);
  if (error) throw error;
  const current = (data ?? []).map((row) => String(row.user_id));
  const removed = current.filter((id) => !wanted.includes(id));
  const added = wanted.filter((id) => !current.includes(id));
  if (removed.length) {
    const { error: deleteError } = await client
      .from("task_assignees")
      .delete()
      .eq("task_id", taskId)
      .in("user_id", removed);
    if (deleteError) throw deleteError;
  }
  if (added.length) {
    const { error: insertError } = await client
      .from("task_assignees")
      .insert(added.map((userId) => ({ task_id: taskId, user_id: userId, assigned_by: actor })));
    if (insertError) throw insertError;
  }
  await client.from("tasks").update({ updated_at: new Date().toISOString() }).eq("id", taskId);
  return getTask(taskId);
};

/**
 * Abhaken schiebt die Aufgabe oben in die Erledigt-Lane ihrer Liste, wieder
 * öffnen oben in die erste Lane. Hat die Liste keine Erledigt-Lane, bleibt
 * die Karte stehen und ist nur abgehakt.
 */
export const setTaskDone = async (id: string, done: boolean, actor: string) => {
  const board = await getTaskBoard(id);
  const lanes = board ? await ensureLanes(board) : [];
  const current = await getTask(id);
  const currentLane = lanes.find((lane) => lane.id === current.laneId) ?? null;
  const target = done
    ? firstDoneLane(lanes)
    : currentLane && !currentLane.isDone
      ? null
      : firstOpenLane(lanes);
  const now = new Date().toISOString();
  const { error } = await createSupabaseAdminClient()
    .from("tasks")
    .update({
      done_at: done ? (current.doneAt ?? now) : null,
      done_by: done ? actor : null,
      updated_at: now,
      ...(target && target.id !== current.laneId
        ? { lane_id: target.id, lane_position: await laneEdgePosition(target.id, "top") }
        : {}),
    })
    .eq("id", id);
  if (error) throw error;
  return getTask(id);
};

/**
 * Zieht die Aufgabe in eine Lane derselben Liste. Die Lane entscheidet, ob
 * sie erledigt ist. Liefert null, wenn die Lane zu einer anderen Liste gehört.
 */
export const moveTask = async (id: string, laneId: string, position: number, actor: string) => {
  const [lane, board, current] = await Promise.all([getLane(laneId), getTaskBoard(id), getTask(id)]);
  if (!lane || lane.board !== board) return null;
  const now = new Date().toISOString();
  const { error } = await createSupabaseAdminClient()
    .from("tasks")
    .update({
      lane_id: lane.id,
      lane_position: position,
      updated_at: now,
      ...(lane.isDone && !current.doneAt ? { done_at: now, done_by: actor } : {}),
      ...(!lane.isDone && current.doneAt ? { done_at: null, done_by: null } : {}),
    })
    .eq("id", id);
  if (error) throw error;
  return getTask(id);
};

export type TaskChange = {
  title?: string;
  notes?: string | null;
  dueDate?: string | null;
  priority?: TaskPriority | null;
  projectId?: string;
};

export const updateTask = async (id: string, change: TaskChange) => {
  const { error } = await createSupabaseAdminClient()
    .from("tasks")
    .update({
      ...(change.title !== undefined ? { title: change.title } : {}),
      ...(change.notes !== undefined ? { notes: change.notes } : {}),
      ...(change.dueDate !== undefined ? { due_date: change.dueDate } : {}),
      ...(change.priority !== undefined ? { priority: change.priority } : {}),
      ...(change.projectId !== undefined ? { project_id: change.projectId } : {}),
      updated_at: new Date().toISOString(),
    })
    .eq("id", id);
  if (error) throw error;
  return getTask(id);
};

export const deleteTask = async (id: string) => {
  const { error } = await createSupabaseAdminClient().from("tasks").delete().eq("id", id);
  if (error) throw error;
};

/** Löscht das Projekt samt seiner Aufgaben (on delete cascade). */
export const deleteProject = async (id: string) => {
  const { error } = await createSupabaseAdminClient().from("task_projects").delete().eq("id", id);
  if (error) throw error;
};

/** Aufgabe samt Board und Projektname — für eingeblendete Aufgaben. */
export type TaskWithProject = Task & {
  board: string;
  projectName: string;
  doneBy: string | null;
  /** Name der Lane in ihrer eigenen Liste, z. B. „In Arbeit“. */
  laneName: string | null;
};

const TASK_WITH_PROJECT = `${TASK_COLUMNS}, done_by, task_projects(board, name), task_lanes(name)`;

const mapTaskWithProject = (row: Row): TaskWithProject => {
  const project = (row.task_projects as Row | null) ?? {};
  return {
    ...mapTask(row),
    board: String(project.board ?? ""),
    projectName: String(project.name ?? ""),
    doneBy: text(row.done_by),
    laneName: text((row.task_lanes as Row | null)?.name),
  };
};

/** Alle Aufgaben, denen die Person zugewiesen ist, aus allen Boards. */
export const listAssignedTasks = async (userId: string): Promise<TaskWithProject[]> => {
  const client = createSupabaseAdminClient();
  const { data, error } = await client
    .from("task_assignees")
    .select("task_id")
    .eq("user_id", userId);
  if (error) throw error;
  const ids = (data ?? []).map((row) => String(row.task_id));
  if (!ids.length) return [];
  const { data: tasks, error: tasksError } = await client
    .from("tasks")
    .select(TASK_WITH_PROJECT)
    .in("id", ids)
    .order("created_at", { ascending: false });
  if (tasksError) throw tasksError;
  return ((tasks ?? []) as unknown as Row[]).map(mapTaskWithProject);
};

/** Alle Aufgaben zu einer Mail (Message-ID), aus allen Boards. */
export const listTasksByMessageId = async (messageId: string): Promise<TaskWithProject[]> => {
  const { data, error } = await createSupabaseAdminClient()
    .from("tasks")
    .select(TASK_WITH_PROJECT)
    .eq("source_message_id", messageId)
    .order("created_at");
  if (error) throw error;
  return ((data ?? []) as unknown as Row[]).map(mapTaskWithProject);
};

/** Die Aufgabe dieser Mail in diesem Projekt, falls schon angelegt. */
export const findTaskByMessage = async (projectId: string, messageId: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("tasks")
    .select(TASK_COLUMNS)
    .eq("project_id", projectId)
    .eq("source_message_id", messageId)
    .maybeSingle();
  if (error) throw error;
  return data ? mapTask(data as unknown as Row) : null;
};

/**
 * Zähler am Menüpunkt „Aufgaben“: offene Aufgaben der persönlichen Liste
 * (`personalBoard`, also user:<id>) plus offene zugewiesene aus anderen
 * Listen. Jede Aufgabe zählt einmal, auch wenn sie in der eigenen Liste steht
 * und zugewiesen ist.
 */
export const countOpenPersonalTasks = async (userId: string, personalBoard: string) => {
  const [own, assigned] = await Promise.all([
    createSupabaseAdminClient()
      .from("tasks")
      .select("id, task_projects!inner(board)")
      .eq("task_projects.board", personalBoard)
      .is("done_at", null),
    listAssignedTasks(userId),
  ]);
  if (own.error) throw own.error;
  const ids = new Set((own.data ?? []).map((row) => String(row.id)));
  for (const task of assigned) if (!task.doneAt) ids.add(task.id);
  return ids.size;
};
