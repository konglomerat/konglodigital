import { describe, expect, it } from "vitest";

import type { UserAccess } from "@/lib/access/access";
import type { RoleName } from "@/lib/access/role-config";

import { accessibleBoards, personalBoardKey, resolveBoard } from "./boards";

const accessWith = (...roles: RoleName[]): UserAccess => ({
  userId: "me",
  assignments: roles.map((role) => ({
    id: role,
    userId: "me",
    role,
    scopeId: null,
    grantedBy: null,
    createdAt: null,
  })),
});

describe("Aufgabenlisten", () => {
  it("gibt ohne Verwaltungszugang keine persönliche Liste", () => {
    expect(resolveBoard(accessWith(), "me", "personal")).toBeNull();
    expect(resolveBoard(null, "me", "personal")).toBeNull();
    expect(accessibleBoards(accessWith())).toEqual([]);
  });

  it("löst „personal“ auf die eigene Liste auf", () => {
    const access = accessWith("admin");
    expect(resolveBoard(access, "me", "personal")).toBe(personalBoardKey("me"));
    expect(resolveBoard(access, "me", personalBoardKey("me"))).toBe(personalBoardKey("me"));
  });

  it("verweigert fremde persönliche Listen, auch Admins", () => {
    expect(resolveBoard(accessWith("admin"), "me", personalBoardKey("someone"))).toBeNull();
  });

  it("nimmt die echte Anmeldung statt der Rechte-ID", () => {
    // In der Rechte-Vorschau trägt access die ID der angesehenen Person.
    const preview = { ...accessWith("admin"), userId: "other" };
    expect(resolveBoard(preview, "me", "personal")).toBe(personalBoardKey("me"));
  });

  it("zeigt die persönliche Liste zuerst", () => {
    expect(accessibleBoards(accessWith("admin"))[0]).toBe("personal");
  });

  it("lehnt unbekannte Listen ab", () => {
    expect(resolveBoard(accessWith("admin"), "me", "gibtsnicht")).toBeNull();
    expect(resolveBoard(accessWith("admin"), "me", "")).toBeNull();
  });
});
