// Verwaltungsa Liste der Campai-Kontakte

/** Die Kontakttypen, nach denen `crm/contacts/list` filtern kann. */
export const CAMPAI_CONTACT_TYPES = [
  "member",
  "contributor",
  "employee",
  "customer",
  "sponsor",
  "supplier",
  "address",
] as const;

export type CampaiContactType = (typeof CAMPAI_CONTACT_TYPES)[number];

export const isCampaiContactType = (value: unknown): value is CampaiContactType =>
  typeof value === "string" &&
  (CAMPAI_CONTACT_TYPES as readonly string[]).includes(value);


export type CampaiDirectoryContact = {
  /** Die CRM-ID des Kontakts — das, was in `member_profiles` steht. */
  id: string;
  name: string;
  email: string | null;
  /** Weitere Adressen aus „Alternative Kommunikation", kleingeschrieben. */
  alternativeEmails: string[];
  memberNumber: string | null;
  /** Die Nummern je Rolle (Mitglied „0201“, Ehrenamt „TR-00000006“ …), nur belegte. */
  contactNumbers: Partial<Record<CampaiContactType, string>>;
  debtorAccount: number | null;
  /** Kontostand in Euro, negativ = schuldet dem Verein. */
  balance: number | null;
  segments: string[];
  tags: string[];
  types: string[];
  /** Die Rollen aus `types`, die nicht beendet sind — siehe `endedRoles`. */
  activeTypes: CampaiContactType[];
  entryAt: string | null;
  exitAt: string | null;
  terminatedAt: string | null;
};

export type CampaiNameParts = {
  firstName: string;
  lastName: string;
};

const requiredEnv = (name: string) => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing ${name} environment variable.`);
  }
  return value;
};

const toRecord = (value: unknown): Record<string, unknown> | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
};

const toStringValue = (value: unknown): string | null => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

const toInteger = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === "string") {
    const parsed = Number.parseInt(value.trim(), 10);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const toCents = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.trunc(value) : 0;

const toStringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => toStringValue(entry))
    .filter((entry): entry is string => Boolean(entry));
};

/**
 * Campai führt den Debitorensaldo in Cent und aus Sicht des Vereins:
 * `totalOwedFromDebtor` ist offen gegen das Mitglied. Die Kontaktliste zeigt
 * den Saldo aus Sicht des Mitglieds in Euro — negativ heißt also, dass es dem
 * Verein noch etwas schuldet.
 */
const normalizeBalance = (debtor: Record<string, unknown> | null) => {
  if (!debtor) {
    return null;
  }
  const cents =
    toCents(debtor.totalOwedToDebtor) - toCents(debtor.totalOwedFromDebtor);
  return cents / 100;
};

const normalizeAlternativeEmails = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry) => toStringValue(toRecord(entry)?.email)?.toLowerCase())
    .filter((entry): entry is string => Boolean(entry));
};

const isPast = (value: unknown) => {
  const date = toStringValue(value);
  if (!date) return false;
  const time = new Date(date).getTime();
  return Number.isFinite(time) && time <= Date.now();
};

/**
 * Jede Rolle hat in Campai ihr eigenes Ende: wer als Mitglied ausgetreten ist,
 * kann weiter Ehrenamt machen. Ohne eigenes Ende (Kunde, Förderer …) gilt eine
 * Rolle als laufend.
 */
const endedRoles = (record: Record<string, unknown>) => {
  const ended = new Set<CampaiContactType>();
  const member = toRecord(record.member);
  if (member && (isPast(member.exitAt) || isPast(member.terminatedAt))) {
    ended.add("member");
  }
  const contributor = toRecord(record.contributor);
  if (
    contributor &&
    (contributor.status === "inactive" || isPast(contributor.contributionEndAt))
  ) {
    ended.add("contributor");
  }
  const employee = toRecord(record.employee);
  if (
    employee &&
    (employee.status === "inactive" ||
      isPast(employee.employmentEndAt) ||
      isPast(employee.terminatedAt) ||
      isPast(employee.lastWorkingDayAt))
  ) {
    ended.add("employee");
  }
  return ended;
};

const normalizeContactNumbers = (value: unknown) => {
  const record = toRecord(value);
  const numbers: Partial<Record<CampaiContactType, string>> = {};
  for (const type of CAMPAI_CONTACT_TYPES) {
    const number = toStringValue(record?.[type]);
    if (number) numbers[type] = number;
  }
  return numbers;
};

const normalizeCampaiContact = (
  record: Record<string, unknown>,
): CampaiDirectoryContact | null => {
  const id = toStringValue(record._id);
  const name = toStringValue(record.name);

  if (!id || !name) {
    return null;
  }

  const member = toRecord(record.member);
  const debtor = toRecord(record.debtor);
  const communication = toRecord(record.communication);
  const contactNumbers = toRecord(record.contactNumbers);

  const types = toStringArray(record.types);
  const ended = endedRoles(record);

  return {
    id,
    name,
    email: toStringValue(communication?.email)?.toLowerCase() ?? null,
    alternativeEmails: normalizeAlternativeEmails(
      record.alternativeCommunications,
    ),
    memberNumber: toStringValue(contactNumbers?.member),
    contactNumbers: normalizeContactNumbers(contactNumbers),
    debtorAccount: toInteger(debtor?.account),
    balance: normalizeBalance(debtor),
    segments: toStringArray(record.segments),
    tags: toStringArray(record.tags),
    types,
    activeTypes: types.filter(
      (type): type is CampaiContactType =>
        isCampaiContactType(type) && !ended.has(type),
    ),
    entryAt: toStringValue(member?.entryAt),
    exitAt: toStringValue(member?.exitAt),
    terminatedAt: toStringValue(member?.terminatedAt),
  };
};

/** Für die Liste: läuft die gefilterte Rolle — ohne Filter irgendeine? */
const hasActiveRole = (
  contact: CampaiDirectoryContact,
  types?: readonly CampaiContactType[],
) =>
  types && types.length > 0
    ? types.some((type) => contact.activeTypes.includes(type))
    : contact.activeTypes.length > 0;

/** Mitglied mit laufender Mitgliedschaft. */
const isActiveMember = (contact: CampaiDirectoryContact) =>
  contact.activeTypes.includes("member");

/** Mehr nimmt `crm/contacts/list` pro Seite nicht an. */
const CAMPAI_PAGE_SIZE = 100;

const campaiRequest = async (path: string, body?: unknown): Promise<unknown> => {
  const apiKey = requiredEnv("CAMPAI_API_KEY");
  const organizationId = requiredEnv("CAMPAI_ORGANIZATION_ID");
  const mandateId = requiredEnv("CAMPAI_MANDATE_ID");

  const response = await fetch(
    `https://cloud.campai.com/api/${organizationId}/${mandateId}/${path}`,
    {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
    },
  );

  const text = await response.text();
  const payload = text ? JSON.parse(text) : null;

  // 404 und 400 sind für den Abruf einer einzelnen ID keine Ausnahme, sondern
  // die Antwort „kenne ich nicht" — Campai weist eine ID, die keine ObjectId
  // ist, mit 400 ab. Beides fängt der Aufrufer selbst ab.
  if (!response.ok && response.status !== 404 && response.status !== 400) {
    throw new Error(
      text || `Campai-Kontakte konnten nicht geladen werden (${response.status}).`,
    );
  }

  return payload;
};

const fetchCampaiContactsPage = async (
  offset: number,
  types?: readonly CampaiContactType[],
) => {
  const payload = await campaiRequest("crm/contacts/list", {
    limit: CAMPAI_PAGE_SIZE,
    offset,
    returnCount: false,
    ...(types && types.length > 0 ? { types } : {}),
  });

  const contacts = toRecord(payload)?.contacts;
  const rawList = Array.isArray(contacts) ? contacts : [];

  return rawList
    .map((entry) => {
      const record = toRecord(entry);
      return record ? normalizeCampaiContact(record) : null;
    })
    .filter((entry): entry is CampaiDirectoryContact => Boolean(entry));
};

/**
 * Der Kontakt zu einer gespeicherten ID — ein Aufruf. `null`, wenn Campai die
 * ID nicht kennt; dann ist die Verknüpfung im Profil falsch und gehört in der
 * Nutzerverwaltung neu gesetzt.
 */
const findCampaiContactById = async (contactId: string) => {
  const normalizedId = contactId.trim();
  if (!normalizedId) {
    return null;
  }

  const payload = await campaiRequest(
    `crm/contacts/${encodeURIComponent(normalizedId)}`,
  );
  const record = toRecord(payload);
  return record ? normalizeCampaiContact(record) : null;
};

export type CampaiContactStatus = "active" | "inactive";

export const isCampaiContactStatus = (
  value: unknown,
): value is CampaiContactStatus => value === "active" || value === "inactive";

/**
 * Die Kontakte Seite für Seite, so wie Campai sie liefert — wer sie gleich
 * weiterreicht, muss nicht auf die letzte Seite warten. `types` filtert schon
 * in Campai. `active` heißt, dass eben diese Rolle läuft (ohne `types`:
 * irgendeine), `inactive` das Gegenteil — eine beendete Mitgliedschaft, ein
 * ruhendes Ehrenamt.
 */
export async function* streamCampaiContacts(
  types?: readonly CampaiContactType[],
  status: CampaiContactStatus = "active",
): AsyncGenerator<CampaiDirectoryContact[]> {
  const seen = new Set<string>();
  const wanted = status === "active";

  for (let offset = 0; offset < 10000; offset += CAMPAI_PAGE_SIZE) {
    const contacts = await fetchCampaiContactsPage(offset, types);

    const page: CampaiDirectoryContact[] = [];
    for (const contact of contacts) {
      if (seen.has(contact.id)) continue;
      seen.add(contact.id);
      if (hasActiveRole(contact, types) === wanted) {
        page.push(contact);
      }
    }
    if (page.length > 0) {
      yield page;
    }

    if (contacts.length < CAMPAI_PAGE_SIZE) {
      break;
    }
  }
}

export const listAllActiveCampaiContacts = async (
  types?: readonly CampaiContactType[],
) => {
  const collected: CampaiDirectoryContact[] = [];
  for await (const page of streamCampaiContacts(types, "active")) {
    collected.push(...page);
  }
  return collected;
};

/**
 * Der Kontakt zu einer ID, solange irgendeine seiner Rollen läuft — auch ein
 * ehemaliges Mitglied, das weiter Ehrenamt macht.
 */
export const getCampaiActiveContactById = async (contactId: string) => {
  const contact = await findCampaiContactById(contactId);
  return contact && hasActiveRole(contact) ? contact : null;
};

/** Der Kontakt zu einer ID, aber nur solange die Mitgliedschaft läuft. */
export const getCampaiActiveMemberContactById = async (contactId: string) => {
  const contact = await findCampaiContactById(contactId);
  return contact && isActiveMember(contact) ? contact : null;
};

/** Bestehende Mitglieder können ihr digitales Konto per E-Mail aktivieren. */
export const getCampaiActiveMemberContactByEmail = async (email: string) => {
  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail) return null;

  for (let offset = 0; offset < 10000; offset += CAMPAI_PAGE_SIZE) {
    const contacts = await fetchCampaiContactsPage(offset);
    const contact = contacts.find(
      (entry) =>
        entry.email === normalizedEmail && isActiveMember(entry),
    );
    if (contact) return contact;
    if (contacts.length < CAMPAI_PAGE_SIZE) break;
  }

  return null;
};

export const splitCampaiContactName = (name: string): CampaiNameParts => {
  const parts = name.trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return { firstName: "", lastName: "" };
  }
  if (parts.length === 1) {
    return { firstName: parts[0], lastName: "" };
  }
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  };
};

export const buildCampaiProfileData = (contact: CampaiDirectoryContact) => ({
  campai_contact_id: contact.id,
  campai_member_number: contact.memberNumber,
  campai_debtor_account: contact.debtorAccount,
  campai_segments: contact.segments,
  campai_name: contact.name,
  avatar_url: null,
  short_bio: null,
});
