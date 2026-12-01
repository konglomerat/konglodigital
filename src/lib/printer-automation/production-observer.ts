import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { fetchPrintJobsFromCloud } from "@/lib/bambu-cloud";
import type { BambuPrinter } from "@/lib/bambu";
import { isFreshPrinterState } from "./decision";

export async function recordFinishedPrint(
  printer: string,
  key: string,
  task: string | undefined,
  title: string,
  started: string | undefined,
  ended: string,
  failed: boolean,
) {
  const { error } = await createSupabaseAdminClient().rpc("observe_printer_production", {
    p_printer: printer,
    p_key: key,
    p_task: task ?? null,
    p_title: title,
    p_started: started ?? null,
    p_ended: ended,
    p_failed: failed,
  });
  if (error) throw error;
}

let lastSync = 0;
export async function syncProductionHistory(printers: BambuPrinter[], now: number) {
  if (now - lastSync < 5 * 60_000) return;
  const jobs = await fetchPrintJobsFromCloud(100);
  const known = new Map(printers.map((p) => [p.id, p]));
  const db = createSupabaseAdminClient();
  const ids = jobs.map((job) => job.id).filter((id) => /^\d{1,24}$/.test(id));
  if (!ids.length) return;
  const { data, error } = await db
    .from("printer_production")
    .select("printer_id,task_id,outcome,machine_failed")
    .in("task_id", ids);
  if (error) throw error;
  const recorded = new Map(data?.map((row) => [row.printer_id + ":" + row.task_id, row]));
  for (const job of jobs) {
    const p = known.get(job.deviceId ?? "");
    if (!p || !/^\d{1,24}$/.test(job.id) || !job.endTime || !Number.isFinite(Date.parse(job.endTime)))
      continue;
    const failed = ["3", "4"].includes(job.status);
    if (!failed && job.status !== "2") continue;
    if (p.jobId === job.id && ["printing", "paused", "error"].includes(p.status)) continue;
    // Some Bambu tasks briefly look cancelled before the device reports its real state.
    if (
      failed &&
      ((!isFreshPrinterState(p, now) && now - Date.parse(job.endTime) < 86400_000) ||
        now - Date.parse(job.endTime) < 5 * 60_000)
    )
      continue;
    const prior = recorded.get(p.id + ":" + job.id);
    if (prior && (!failed || prior.machine_failed || prior.outcome !== "pending")) continue;
    await recordFinishedPrint(p.id, "task:" + job.id, job.id, job.title, job.startTime, job.endTime, failed);
  }
  lastSync = now;
}
