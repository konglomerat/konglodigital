import { describe, expect, it } from "vitest";

import { activityStatus, compactDetail } from "./activity-log-shared";

describe("activityStatus", () => {
  it("leitet ok, warning und error ab", () => {
    expect(activityStatus(true)).toBe("ok");
    expect(activityStatus(true, ["Upload fehlgeschlagen"])).toBe("warning");
    expect(activityStatus(false, ["egal"])).toBe("error");
  });
});

describe("compactDetail", () => {
  it("kürzt lange Strings und große Listen", () => {
    const result = compactDetail({
      file: "x".repeat(5000),
      list: Array.from({ length: 40 }, (_, index) => index),
    }) as { file: string; list: unknown[] };
    expect(result.file.length).toBeLessThan(2100);
    expect(result.file).toContain("5000 Zeichen");
    expect(result.list).toHaveLength(31);
  });

  it("macht Fehler lesbar und lässt undefined weg", () => {
    expect(compactDetail({ error: new Error("Campai 422"), skip: undefined })).toEqual({
      error: { error: "Campai 422" },
    });
  });
});
