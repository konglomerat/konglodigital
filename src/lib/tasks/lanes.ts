// Lanes einer Aufgabenliste — Lesen und Schreiben von task_lanes. Nur mit dem
// Service-Role-Client; das Board prüft die API vorher. Jede Liste hat
// mindestens eine Lane: fehlen sie, legt ensureLanes die Standard-Lanes an.
import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { DEFAULT_LANES, sortLanes } from "./lane-order";
import type { TaskLane } from "./types";

type Row = Record<string, unknown>;

const LANE_COLUMNS = "id, board, name, position, is_done";

const mapLane = (row: Row): TaskLane => ({
  id: String(row.id),
  board: String(row.board),
  name: String(row.name),
  position: Number(row.position ?? 0),
  isDone: row.is_done === true,
});

export const listLanes = async (board: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("task_lanes")
    .select(LANE_COLUMNS)
    .eq("board", board)
    .order("position")
    .order("created_at");
  if (error) throw error;
  return (data ?? []).map(mapLane);
};

/** Die Lanes des Boards; beim ersten Mal die drei Standard-Lanes. */
export const ensureLanes = async (board: string) => {
  const lanes = await listLanes(board);
  if (lanes.length) return lanes;
  const { error } = await createSupabaseAdminClient()
    .from("task_lanes")
    .insert(
      DEFAULT_LANES.map((lane, position) => ({
        board,
        name: lane.name,
        position,
        is_done: lane.isDone,
      })),
    );
  if (error) throw error;
  // Zwei Aufrufe gleichzeitig könnten doppelt anlegen: dann gilt der erste Satz.
  const created = await listLanes(board);
  return dropDuplicateDefaults(created);
};

const dropDuplicateDefaults = async (lanes: TaskLane[]) => {
  if (lanes.length <= DEFAULT_LANES.length) return lanes;
  const keep = lanes.slice(0, DEFAULT_LANES.length);
  const extra = lanes.slice(DEFAULT_LANES.length).map((lane) => lane.id);
  await createSupabaseAdminClient().from("task_lanes").delete().in("id", extra);
  return keep;
};

export const getLane = async (id: string) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("task_lanes")
    .select(LANE_COLUMNS)
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return data ? mapLane(data) : null;
};

/** Neue Lane ganz rechts. */
export const createLane = async (board: string, name: string) => {
  const lanes = await ensureLanes(board);
  const position = lanes.reduce((max, lane) => Math.max(max, lane.position), -1) + 1;
  const { data, error } = await createSupabaseAdminClient()
    .from("task_lanes")
    .insert({ board, name, position })
    .select(LANE_COLUMNS)
    .single();
  if (error) throw error;
  return mapLane(data);
};

/**
 * Hakt alle Aufgaben einer Lane ab oder öffnet sie wieder, je nachdem ob die
 * Lane abhakt. Bereits erledigte behalten Zeit und Person.
 */
export const syncLaneDone = async (laneId: string, isDone: boolean, actor: string) => {
  const now = new Date().toISOString();
  const query = createSupabaseAdminClient().from("tasks");
  const { error } = isDone
    ? await query
        .update({ done_at: now, done_by: actor, updated_at: now })
        .eq("lane_id", laneId)
        .is("done_at", null)
    : await query
        .update({ done_at: null, done_by: null, updated_at: now })
        .eq("lane_id", laneId)
        .not("done_at", "is", null);
  if (error) throw error;
};

export const updateLane = async (
  lane: TaskLane,
  change: { name?: string; isDone?: boolean },
  actor: string,
) => {
  const { data, error } = await createSupabaseAdminClient()
    .from("task_lanes")
    .update({
      ...(change.name !== undefined ? { name: change.name } : {}),
      ...(change.isDone !== undefined ? { is_done: change.isDone } : {}),
    })
    .eq("id", lane.id)
    .select(LANE_COLUMNS)
    .single();
  if (error) throw error;
  if (change.isDone !== undefined && change.isDone !== lane.isDone) {
    await syncLaneDone(lane.id, change.isDone, actor);
  }
  return mapLane(data);
};

/**
 * Entfernt die Lane. Ihre Aufgaben wandern ans Ende der Lane links daneben
 * (bei der ersten: rechts daneben) und übernehmen deren Erledigt-Stand. Die
 * letzte Lane einer Liste bleibt — dann null.
 */
export const deleteLane = async (lane: TaskLane, actor: string) => {
  const client = createSupabaseAdminClient();
  const lanes = sortLanes(await listLanes(lane.board));
  const index = lanes.findIndex((entry) => entry.id === lane.id);
  const target = index > 0 ? lanes[index - 1] : lanes[index + 1];
  if (!target) return null;

  const [{ data: moving, error: movingError }, { data: last, error: lastError }] =
    await Promise.all([
      client
        .from("tasks")
        .select("id, lane_position, created_at")
        .eq("lane_id", lane.id),
      client
        .from("tasks")
        .select("lane_position")
        .eq("lane_id", target.id)
        .not("lane_position", "is", null)
        .order("lane_position", { ascending: false })
        .limit(1),
    ]);
  if (movingError) throw movingError;
  if (lastError) throw lastError;

  const start = Number((last?.[0] as Row | undefined)?.lane_position ?? 0) + 1;
  const ordered = [...((moving ?? []) as Row[])].sort(
    (a, b) =>
      Number(a.lane_position ?? -Date.parse(String(a.created_at)) / 1000) -
      Number(b.lane_position ?? -Date.parse(String(b.created_at)) / 1000),
  );
  await Promise.all(
    ordered.map(async (row, offset) => {
      const { error } = await client
        .from("tasks")
        .update({ lane_id: target.id, lane_position: start + offset })
        .eq("id", String(row.id));
      if (error) throw error;
    }),
  );
  await syncLaneDone(target.id, target.isDone, actor);

  const { error } = await client.from("task_lanes").delete().eq("id", lane.id);
  if (error) throw error;
  return target;
};

/** Kleinste bzw. größte Position einer Lane — für „ganz oben“ und „ganz unten“. */
export const laneEdgePosition = async (laneId: string, edge: "top" | "bottom") => {
  const { data, error } = await createSupabaseAdminClient()
    .from("tasks")
    .select("lane_position")
    .eq("lane_id", laneId)
    .not("lane_position", "is", null)
    .order("lane_position", { ascending: edge === "top" })
    .limit(1);
  if (error) throw error;
  const value = (data?.[0] as Row | undefined)?.lane_position;
  if (value === undefined || value === null) return 0;
  return edge === "top" ? Number(value) - 1 : Number(value) + 1;
};
