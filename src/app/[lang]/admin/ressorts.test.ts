import { describe, expect, it } from "vitest";

import type { UserAccess } from "@/lib/access/access";
import type { RoleName } from "@/lib/access/role-config";

import { getRessort, getVerwaltungEntryHref, getVisibleRessorts } from "./ressorts";

const accessWith = (
  ...entries: [RoleName, string | null][]
): UserAccess => ({
  userId: "user-1",
  assignments: entries.map(([role, scopeId]) => ({
    id: `${role}-${scopeId ?? "global"}`,
    userId: "user-1",
    role,
    scopeId,
    grantedBy: null,
    createdAt: null,
  })),
});

// „Aufgaben“ erscheint bei jedem Verwaltungszugang; eigener Test unten.
const visibleIds = (access: UserAccess | null) =>
  getVisibleRessorts(access)
    .map((ressort) => ressort.id)
    .filter((id) => id !== "aufgaben");

const visibleChildren = (access: UserAccess, id: Parameters<typeof getRessort>[0]) =>
  (getRessort(id).children ?? [])
    .filter((child) => child.canOpen(access))
    .map((child) => child.label);

describe("Verwaltungsmenü", () => {
  it("zeigt Aufgaben oben, sobald irgendein Ressort offen ist", () => {
    expect(getVisibleRessorts(accessWith(["shop", null]))[0]?.id).toBe("aufgaben");
    expect(getVisibleRessorts(accessWith()).map((ressort) => ressort.id)).toEqual([]);
    // Einstieg bleibt das eigentliche Ressort.
    expect(getVerwaltungEntryHref(accessWith(["shop", null]))).toBe("/admin/shop");
  });

  it("zeigt ohne Rolle nichts", () => {
    expect(visibleIds(null)).toEqual([]);
    expect(visibleIds(accessWith())).toEqual([]);
    expect(getVerwaltungEntryHref(null)).toBeNull();
  });

  it("zeigt admin alles", () => {
    expect(visibleIds(accessWith(["admin", null]))).toEqual([
      "buchhaltung",
      "vorstand",
      "admin",
      "vhc",
      "holzwerkstatt",
      "oeffentlichkeitsarbeit",
      "shop",
    ]);
  });

  it("zeigt der Shop-Rolle nur den Shop", () => {
    const access = accessWith(["shop", null]);
    expect(visibleIds(access)).toEqual(["shop"]);
    expect(visibleChildren(access, "shop")).toEqual(["Bestellungen", "Warteliste"]);
  });

  it("zeigt tools im VHC nur das VHC", () => {
    const access = accessWith(["tools", "vhc"]);
    expect(visibleIds(access)).toEqual(["vhc"]);
    expect(getVerwaltungEntryHref(access)).toBe("/admin/volkshaus");
  });

  it("zeigt Bereichs-Buchhaltung die Buchhaltung, aber kein KoFi", () => {
    const access = accessWith(["buchhaltung", "printshop"]);
    expect(visibleIds(access)).toEqual(["buchhaltung"]);
  });

  it("zeigt die Holzwerkstatt nur der Buchhaltung von Holz", () => {
    const access = accessWith(["buchhaltung", "holz"]);
    expect(visibleIds(access)).toEqual(["buchhaltung", "holzwerkstatt"]);
    expect(visibleChildren(access, "holzwerkstatt")).toEqual([
      "Sammelbestellungen",
    ]);
    expect(visibleIds(accessWith(["tools", "holz"]))).toEqual([]);
  });

  it("zeigt Vorstand nur der Rolle Vorstand, nicht der Buchhaltung", () => {
    expect(visibleIds(accessWith(["buchhaltung", null]))).toEqual([
      "buchhaltung",
      "holzwerkstatt",
    ]);
    const access = accessWith(["vorstand", null]);
    expect(visibleIds(access)).toEqual(["vorstand"]);
    expect(visibleChildren(access, "vorstand")).toEqual([
      "KoFi",
      "Ehrenamtsbonus",
      "Anträge Mitgliedschaft",
    ]);
  });

  it("zeigt Admin ohne Rolle Admin nicht", () => {
    expect(visibleIds(accessWith(["tools", "holz"]))).toEqual([]);
  });
});
