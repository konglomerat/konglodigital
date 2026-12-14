import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { readCompletionPhoto, saveCompletionPhoto } from "./local-state";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "plate-"));
  vi.stubEnv("PRINTER_AUTOMATION_DATA_DIR", dir);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

const finishedAt = "2026-12-14T08:00:00Z";
const row = { printer_id: "one", job_key: "task:17", task_id: "17", finished_at: finishedAt };
const target = { key: row.job_key, title: "Clips", finishedAt };

async function frame(background: string, capturedAt = "2026-12-14T08:00:30Z") {
  return {
    jpeg: await sharp({ create: { width: 320, height: 240, channels: 3, background } })
      .jpeg()
      .toBuffer(),
    capturedAt,
  };
}

it("keeps the original frame for the right printer and task, including repeated identical titles", async () => {
  const first = await frame("red");
  await saveCompletionPhoto("one", target, first);
  const photo = await readCompletionPhoto(row);
  expect(photo?.capturedAt).toBe(first.capturedAt);
  expect((await sharp(Buffer.from(photo!.jpeg, "base64")).metadata()).format).toBe("jpeg");
  await saveCompletionPhoto("one", target, await frame("blue"));
  expect(await readCompletionPhoto(row)).toEqual(photo);
  expect(await readCompletionPhoto({ ...row, printer_id: "two" })).toBeNull();
  expect(await readCompletionPhoto({ ...row, task_id: "18" })).toBeNull();
  expect(await readCompletionPhoto({ ...row, job_key: "run:other" })).toEqual(photo);
});

it("keeps local plates distinct and rejects captures outside the completion window", async () => {
  const run = "78f8e71d-9101-4806-a044-90226b609514";
  const local = { ...target, key: "local1", title: "konglo-" + run + ".gcode.3mf" };
  const production = { ...row, task_id: null, job_key: "run:" + run };
  await saveCompletionPhoto("one", local, await frame("yellow", "2026-12-14T08:10:00Z"));
  expect(await readCompletionPhoto(production)).toBeNull();
  await saveCompletionPhoto("one", local, await frame("red"));
  const original = await readCompletionPhoto(production);
  expect(original).toBeTruthy();
  await saveCompletionPhoto("one", { ...local, key: "local2" }, await frame("blue"));
  expect(await readCompletionPhoto(production)).toEqual(original);
  expect(await readCompletionPhoto({ ...production, job_key: "local2" })).not.toEqual(original);
  expect(await readCompletionPhoto({ ...production, finished_at: "2026-11-14T07:30:00Z" })).toBeNull();
});
