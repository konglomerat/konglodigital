import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { POST } from "./route";

const mock = vi.hoisted(() => ({
  people: [
    { id: "max", email: "max@verein.de", name: "Max" },
    { id: "eva", email: "eva@verein.de", name: "Eva" },
  ],
  access: { userId: "max", assignments: [] } as unknown,
  resolveBoard: vi.fn(),
  createTask: vi.fn(),
  findTaskByMessage: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/tasks/people", () => ({
  listTaskPeople: async () => mock.people,
  findPersonByEmail: (people: { email: string }[], email: string) =>
    people.find((p) => p.email === email.toLowerCase()) ?? null,
}));
vi.mock("@/lib/access/server", () => ({ loadAccessOf: async () => mock.access }));
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({}) }));
vi.mock("@/lib/tasks/boards", () => ({
  PERSONAL_BOARD: "personal",
  isPersonalBoardKey: (board: string) => board.startsWith("user:"),
  resolveBoard: mock.resolveBoard,
}));
vi.mock("@/lib/tasks/personal", () => ({ ensurePersonalBoard: async () => null }));
vi.mock("@/lib/tasks/store", () => ({
  findProjectByName: async (board: string, name: string) => ({ id: `${board}/${name}`, board, name }),
  listProjects: async (board: string) => [{ id: `${board}/Allgemein`, board, name: "Allgemein" }],
  findTaskByMessage: mock.findTaskByMessage,
  createTask: mock.createTask,
}));

const secret = "s".repeat(40);

const send = (body: object, token = secret) =>
  POST(
    new NextRequest("https://konglo.test/api/tasks/inbound", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

const mail = {
  messageId: "<abc@mail.example>",
  from: "Anna <anna@example.org>",
  subject: "Tarif ändern",
  date: "2026-12-16T15:02:00Z",
  snippet: "Hallo …",
};

beforeEach(() => {
  vi.stubEnv("TASKS_INBOUND_SECRET", secret);
  mock.resolveBoard.mockImplementation((_access, _user, board: string) =>
    board === "vorstand" ? "vorstand" : null,
  );
  mock.findTaskByMessage.mockResolvedValue(null);
  mock.createTask.mockImplementation(async (input) => ({ id: "t1", ...input }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it("lehnt ein falsches Geheimnis ab", async () => {
  const response = await send({ actorEmail: "max@verein.de", board: "vorstand" }, "x".repeat(40));
  expect(response.status).toBe(401);
});

it("lehnt unbekannte Personen ab", async () => {
  const response = await send({ actorEmail: "fremd@gmail.com", board: "vorstand", email: mail });
  expect(response.status).toBe(403);
  expect((await response.json()).error).toContain("fremd@gmail.com");
});

it("lehnt Listen ohne Recht ab", async () => {
  const response = await send({ actorEmail: "max@verein.de", board: "buchhaltung", email: mail });
  expect(response.status).toBe(403);
  expect(mock.createTask).not.toHaveBeenCalled();
});

it("legt die Aufgabe mit Mail-Infos und Zuständigen an", async () => {
  const response = await send({
    actorEmail: "Max@verein.de",
    board: "vorstand",
    project: "Mitgliederverwaltung",
    priority: "Hoch",
    dueDate: "2026-12-23",
    assignees: ["eva@verein.de", "niemand@verein.de"],
    email: mail,
  });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.duplicate).toBe(false);
  expect(body.unknownAssignees).toEqual(["niemand@verein.de"]);
  expect(mock.createTask).toHaveBeenCalledWith(
    expect.objectContaining({
      projectId: "vorstand/Mitgliederverwaltung",
      title: "Tarif ändern",
      priority: 1,
      dueDate: "2026-12-23",
      assignees: ["eva"],
      createdBy: "max",
      source: expect.objectContaining({ messageId: "abc@mail.example", subject: "Tarif ändern" }),
    }),
  );
});

it("legt dieselbe Mail im selben Projekt nicht doppelt an", async () => {
  mock.findTaskByMessage.mockResolvedValue({ id: "old" });
  const response = await send({ actorEmail: "max@verein.de", board: "vorstand", email: mail });
  const body = await response.json();
  expect(body.duplicate).toBe(true);
  expect(body.task.id).toBe("old");
  expect(mock.createTask).not.toHaveBeenCalled();
});
