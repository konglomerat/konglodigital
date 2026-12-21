import { describe, expect, it } from "vitest";

import {
  firstDoneLane,
  firstOpenLane,
  laneForForeignTask,
  nextProjectColor,
  positionBetween,
  projectColor,
  resolveLaneId,
  sortLaneTasks,
} from "./lane-order";
import type { TaskLane, TaskProject } from "./types";

const lanes: TaskLane[] = [
  { id: "done", board: "b", name: "Erledigt", position: 2, isDone: true },
  { id: "new", board: "b", name: "Neu", position: 0, isDone: false },
  { id: "doing", board: "b", name: "In Arbeit", position: 1, isDone: false },
];

describe("positionBetween", () => {
  it("liegt zwischen zwei Nachbarn", () => {
    expect(positionBetween(1, 2)).toBe(1.5);
  });
  it("liegt vor dem ersten und hinter dem letzten", () => {
    expect(positionBetween(null, 5)).toBe(4);
    expect(positionBetween(5, null)).toBe(6);
    expect(positionBetween(null, null)).toBe(0);
  });
});

describe("sortLaneTasks", () => {
  it("sortiert nach Position, ohne Position die neueste zuerst", () => {
    const tasks = [
      { id: "a", lanePosition: null, createdAt: "2026-12-01T10:00:00Z" },
      { id: "b", lanePosition: null, createdAt: "2026-12-10T10:00:00Z" },
      { id: "c", lanePosition: -1e10, createdAt: "2026-11-01T10:00:00Z" },
    ];
    expect(sortLaneTasks(tasks).map((task) => task.id)).toEqual(["c", "b", "a"]);
  });
});

describe("Lanes", () => {
  it("findet die erste offene und die erste Erledigt-Lane nach Position", () => {
    expect(firstOpenLane(lanes)?.id).toBe("new");
    expect(firstDoneLane(lanes)?.id).toBe("done");
    expect(firstDoneLane(lanes.filter((lane) => !lane.isDone))).toBeNull();
  });

  it("legt Aufgaben ohne bekannte Lane nach erledigt oder offen ab", () => {
    expect(resolveLaneId({ laneId: "doing", doneAt: null }, lanes)).toBe("doing");
    expect(resolveLaneId({ laneId: "weg", doneAt: null }, lanes)).toBe("new");
    expect(resolveLaneId({ laneId: null, doneAt: "2026-12-01" }, lanes)).toBe("done");
  });

  it("ohne Erledigt-Lane bleiben erledigte in der ersten", () => {
    const open = lanes.filter((lane) => !lane.isDone);
    expect(resolveLaneId({ laneId: null, doneAt: "2026-12-01" }, open)).toBe("new");
  });

  it("ordnet eingeblendete Aufgaben der Lane gleichen Namens zu", () => {
    expect(laneForForeignTask({ doneAt: null, laneName: "in arbeit" }, lanes)).toBe("doing");
    expect(laneForForeignTask({ doneAt: null, laneName: "Warten" }, lanes)).toBe("new");
    expect(laneForForeignTask({ doneAt: "2026-12-01", laneName: "In Arbeit" }, lanes)).toBe("done");
  });
});

describe("Projektfarben", () => {
  const project = (id: string, color: TaskProject["color"] = null): TaskProject => ({
    id,
    board: "b",
    name: id,
    position: 0,
    color,
  });

  it("nimmt die gespeicherte Farbe, sonst reihum", () => {
    const projects = [project("a"), project("b", "braun"), project("c")];
    expect(projectColor(projects[1], projects)).toBe("braun");
    expect(projectColor(projects[2], projects)).toBe("gelb");
  });

  it("schlägt die am seltensten benutzte Farbe vor", () => {
    expect(nextProjectColor([])).toBe("pink");
    expect(nextProjectColor([{ color: "pink" }, { color: "blau" }])).toBe("gelb");
  });
});
