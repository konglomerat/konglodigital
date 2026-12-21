// Gemeinsame Anfragen der Aufgaben-Ansichten (Leiste und Lanes).
import type { TaskPerson } from "@/lib/tasks/types";

export const request = async <T,>(url: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "Das hat nicht geklappt.");
  return body as T;
};

// Personen zum Zuweisen: einmal je Seitenaufruf geladen und von allen Listen
// geteilt — die Abfrage geht über alle Konten und ist langsam.
let peopleRequest: Promise<{ people: TaskPerson[]; me: string }> | null = null;
export const loadPeople = () => {
  peopleRequest ??= request<{ people: TaskPerson[]; me: string }>("/api/tasks/people").catch(
    (error: unknown) => {
      peopleRequest = null;
      throw error;
    },
  );
  return peopleRequest;
};

/** Suche nach der Mail in Gmail — findet sie in jedem Postfach mit einer Kopie. */
export const gmailUrl = (messageId: string) =>
  `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(`rfc822msgid:${messageId}`)}`;

export const formatDateTime = (value: string | null | undefined) => {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("de-DE", { dateStyle: "medium", timeStyle: "short" });
};
