// Wem man Aufgaben zuweisen kann: allen Konten mit Verwaltungszugang. Andere
// sähen den Aufgabenbereich nicht.
import "server-only";

import { hasVerwaltungAccess } from "@/app/[lang]/admin/ressorts";
import { listAssignments } from "@/lib/access/assignments";
import { listPeople } from "@/lib/access/people";
import { toUserAccess } from "@/lib/access/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import type { TaskPerson } from "./types";

export const listTaskPeople = async (): Promise<TaskPerson[]> => {
  const client = createSupabaseAdminClient();
  const [people, assignments] = await Promise.all([listPeople(client), listAssignments(client)]);
  return people
    .filter((person) => hasVerwaltungAccess(toUserAccess(person, assignments)))
    .map((person) => ({ id: person.id, email: person.email, name: person.name || person.email }))
    .sort((a, b) => a.name.localeCompare(b.name, "de"));
};

/** Findet eine Person über ihre Mailadresse (Groß-/Kleinschreibung egal). */
export const findPersonByEmail = (people: TaskPerson[], email: string) => {
  const wanted = email.trim().toLowerCase();
  return people.find((person) => person.email.trim().toLowerCase() === wanted) ?? null;
};

/** Nur Personen mit Verwaltungszugang; Unbekanntes fällt still heraus. */
export const readAssignees = async (value: unknown) => {
  if (!Array.isArray(value) || value.length === 0) return [];
  const allowed = new Set((await listTaskPeople()).map((person) => person.id));
  return value.filter((id): id is string => typeof id === "string" && allowed.has(id));
};
