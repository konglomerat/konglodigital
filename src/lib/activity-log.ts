import { after } from "next/server";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import {
  type ActivityArea,
  type ActivityStatus,
  activityStatus,
  compactDetail,
} from "./activity-log-shared";

export {
  ACTIVITY_AREAS,
  type ActivityArea,
  type ActivityStatus,
  activityStatus,
  errorMessage,
} from "./activity-log-shared";

// Aktivitätslog (Verwaltung → Admin → Log). Jede Aktion, die Verwaltung oder
// Mitglieder auslösen, hinterlässt einen Eintrag — vor allem, damit man sieht,
// was nicht in Campai ankam. Geschrieben wird nach der Antwort (after()), ein
// Fehler beim Loggen bricht nie die eigentliche Aktion.

const TABLE = "activity_log";

type ActorLike = {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
};

export type ActivityEntry = {
  /** Wer es ausgelöst hat; null bei öffentlichen Formularen. */
  actor?: ActorLike | null;
  /** Name, falls kein Konto (z. B. Mitgliedsantrag) oder genauer als das Konto. */
  actorName?: string | null;
  area: ActivityArea;
  action: string;
  status: ActivityStatus;
  /** Als Funktion, wenn der Satz erst nachgeladen werden muss (z. B. ein
   *  Mitgliedsname) — läuft dann ebenfalls erst nach der Antwort. */
  summary: string | (() => Promise<string>);
  campaiRef?: string | null;
  detail?: unknown;
};

const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : null;

const actorNameOf = (actor: ActorLike | null | undefined) => {
  if (!actor) return null;
  const meta = actor.user_metadata ?? {};
  const fullName = [text(meta.first_name), text(meta.last_name)]
    .filter(Boolean)
    .join(" ");
  return fullName || text(meta.campai_name) || text(actor.email) || null;
};

const insert = async (
  row: Record<string, unknown>,
  summary: ActivityEntry["summary"],
) => {
  if (process.env.VITEST) return;
  try {
    row.summary = (
      typeof summary === "string"
        ? summary
        : await summary().catch(() => String(row.action))
    ).slice(0, 500);
    const { error } = await createSupabaseAdminClient().from(TABLE).insert(row);
    if (error) throw error;
  } catch (error) {
    console.error("[activity-log] Eintrag nicht gespeichert", error, row);
  }
};

export const logActivity = (entry: ActivityEntry) => {
  const row = {
    actor_user_id: entry.actor?.id ?? null,
    actor_name: text(entry.actorName) ?? actorNameOf(entry.actor),
    area: entry.area,
    action: entry.action,
    status: entry.status,
    summary: "",
    campai_ref: entry.campaiRef ?? null,
    detail: entry.detail === undefined ? null : compactDetail(entry.detail),
  };
  try {
    after(() => insert(row, entry.summary));
  } catch {
    // Außerhalb eines Requests (Skripte): direkt, ohne zu warten.
    void insert(row, entry.summary);
  }
};

/** Kurzform für Routen: Status aus ok/Warnungen, Warnungen landen im Detail. */
export const logResult = (
  entry: Omit<ActivityEntry, "status"> & {
    ok: boolean;
    warnings?: (string | null | undefined)[];
  },
) => {
  const { ok, warnings, detail, ...rest } = entry;
  const list = (warnings ?? []).filter((item): item is string => Boolean(item));
  logActivity({
    ...rest,
    status: activityStatus(ok, list),
    detail:
      list.length > 0
        ? { ...(detail && typeof detail === "object" ? detail : { detail }), warnings: list }
        : detail,
  });
};

export type ActivityRow = {
  id: string;
  createdAt: string;
  actorUserId: string | null;
  actorName: string | null;
  area: string;
  action: string;
  status: ActivityStatus;
  summary: string;
  campaiRef: string | null;
  detail: unknown;
};

export const listActivity = async ({
  status,
  area,
  before,
  limit = 100,
}: {
  /** "problems" = warning und error. */
  status?: "problems" | ActivityStatus;
  area?: string;
  before?: string;
  limit?: number;
}): Promise<ActivityRow[]> => {
  let query = createSupabaseAdminClient()
    .from(TABLE)
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (status === "problems") query = query.neq("status", "ok");
  else if (status) query = query.eq("status", status);
  if (area) query = query.eq("area", area);
  if (before) query = query.lt("created_at", before);

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((row: Record<string, unknown>) => ({
    id: String(row.id),
    createdAt: String(row.created_at),
    actorUserId: (row.actor_user_id as string | null) ?? null,
    actorName: (row.actor_name as string | null) ?? null,
    area: String(row.area),
    action: String(row.action),
    status: row.status as ActivityStatus,
    summary: String(row.summary),
    campaiRef: (row.campai_ref as string | null) ?? null,
    detail: row.detail ?? null,
  }));
};
