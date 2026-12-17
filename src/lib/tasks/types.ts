export type TaskPriority = 1 | 2 | 3;

export type TaskProject = {
  id: string;
  board: string;
  name: string;
  position: number;
  /**
   * Nur zur Anzeige zusammengestellt (z. B. „Mir zugewiesen“), nicht
   * gespeichert: keine neuen Aufgaben, nicht löschbar.
   */
  virtual?: boolean;
};

/** Woher eine Aufgabe stammt, wenn sie aus einer Mail angelegt wurde. */
export type TaskEmailSource = {
  from: string | null;
  subject: string | null;
  snippet: string | null;
  date: string | null;
  /** Message-ID-Header ohne <>. */
  messageId: string | null;
};

export type Task = {
  id: string;
  projectId: string;
  title: string;
  /** YYYY-MM-DD oder null. */
  dueDate: string | null;
  priority: TaskPriority | null;
  doneAt: string | null;
  createdAt: string;
  /** User-ID der Person, die die Aufgabe angelegt hat (ältere Aufgaben: null). */
  createdBy?: string | null;
  notes?: string | null;
  source?: TaskEmailSource | null;
  /** User-IDs der zuständigen Personen. */
  assignees?: string[];
  /** Bei eingeblendeten Aufgaben aus anderen Boards: z. B. „Vorstand · Allgemein“. */
  origin?: string;
  /**
   * Kommt aus einem anderen Bereich (z. B. Onboarding der Mitgliedsanträge) und
   * wird dort erledigt — die Leiste zeigt ihn als Link, ohne Häkchen.
   */
  href?: string;
};

export type TaskBoardData = {
  projects: TaskProject[];
  tasks: Task[];
};

/** Person, der man Aufgaben zuweisen kann. */
export type TaskPerson = {
  id: string;
  email: string;
  name: string;
};
