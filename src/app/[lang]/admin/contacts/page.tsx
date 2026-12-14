"use client";

import {
  faCheck,
  faPaperPlane,
  faRotateRight,
  faSpinner,
} from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import Button from "@/components/knglmrt/Button";
import SubPageTitle from "@/app/[lang]/admin/SubPageTitle";
import SearchField from "@/components/knglmrt/SearchField";
import Badge, { type BadgeTone } from "@/components/knglmrt/Badge";
import NativeSelect from "@/components/knglmrt/NativeSelect";
import Notice from "@/components/knglmrt/Notice";
import SegmentedControl from "@/components/knglmrt/SegmentedControl";
import { Table, TBody, Td, THead, Th, Tr } from "@/components/knglmrt/Table";

type InviteStatus = "idle" | "loading" | "sent" | "error";

type InviteState = {
  status: InviteStatus;
  message?: string;
};

type ContactInviteStatus = "pending" | "invited" | "active";

type CampaiContactRow = {
  id: string;
  name: string;
  email: string | null;
  /** Weitere Adressen aus Campai („Alternative Kommunikation"). */
  alternativeEmails: string[];
  /** Die Adresse, an der ein Konto oder eine Einladung hängt. */
  accountEmail: string | null;
  memberNumber: string | null;
  /** Die Nummer je Rolle, z. B. `{ member: "0201", contributor: "TR-00000006" }`. */
  contactNumbers: Partial<Record<string, string>>;
  balance: number | null;
  tags: string[];
  types: string[];
  entryAt: string | null;
  inviteStatus: ContactInviteStatus;
  invitedAt: string | null;
  userId: string | null;
};

const balanceFormatter = new Intl.NumberFormat("de-DE", {
  style: "currency",
  currency: "EUR",
});

const formatBalance = (value: number | null) => {
  if (value === null || value === undefined) {
    return null;
  }
  return balanceFormatter.format(value);
};

const formatJoinedDate = (value: string | null) => {
  if (!value) {
    return null;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  return parsed.toLocaleDateString("de-DE", {
    dateStyle: "medium",
  });
};

const formatInvitedAt = (value: string | null) => {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toLocaleDateString("de-DE", {
    dateStyle: "medium",
  });
};

const STATUS_STYLES: Record<
  ContactInviteStatus,
  { label: string; tone: BadgeTone }
> = {
  pending: { label: "Pending", tone: "neutral" },
  invited: { label: "Invited", tone: "wartet" },
  active: { label: "Active", tone: "gebucht" },
};

const StatusBadge = ({ status }: { status: ContactInviteStatus }) => {
  const config = STATUS_STYLES[status];
  return <Badge tone={config.tone}>{config.label}</Badge>;
};

const fetchJson = async <T,>(url: string, init?: RequestInit) => {
  const response = await fetch(url, init);
  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & T;
  if (!response.ok) {
    throw new Error(data.error ?? "Anfrage fehlgeschlagen.");
  }
  return data;
};

// Die Kontakttypen, nach denen Campai filtern kann — `all` heißt ohne Filter.
// Förderer und Lieferanten führt der Verein nicht; sie stehen nur unter „Alle“.
type ContactFilter = "member" | "contributor" | "employee" | "customer" | "address" | "all";

const FILTERS: ReadonlyArray<{ value: ContactFilter; label: string }> = [
  { value: "member", label: "Mitglieder" },
  { value: "contributor", label: "Ehrenamt" },
  { value: "employee", label: "Angestellte" },
  { value: "customer", label: "Kunden" },
  { value: "address", label: "Adressen" },
  { value: "all", label: "Alle" },
];

type StatusFilter = "active" | "inactive";

const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: "active", label: "Aktiv" },
  { value: "inactive", label: "Inaktiv" },
];

const TYPE_LABELS: Record<string, string> = {
  member: "Mitglied",
  contributor: "Ehrenamt",
  employee: "Angestellt",
  customer: "Kunde",
  sponsor: "Förderer",
  supplier: "Lieferant",
  address: "Adresse",
};

// Ein Eintrag im Zwischenspeicher je Kombination aus Typ und Status.
type ListKey = `${ContactFilter}:${StatusFilter}`;

/** Alle Filter einer Zeile auf dieselbe Höhe wie Suche und Taste. */
const FILTER_SEGMENT_CLASS_NAME = "min-h-0! h-11 py-0";

type ListState = {
  rows: CampaiContactRow[];
  status: "loading" | "done" | "error";
  error?: string;
};

// Neueste Mitglieder zuerst, alles ohne Eintrittsdatum alphabetisch dahinter.
const compareContacts = (left: CampaiContactRow, right: CampaiContactRow) => {
  const leftTime = left.entryAt ? Date.parse(left.entryAt) : NaN;
  const rightTime = right.entryAt ? Date.parse(right.entryAt) : NaN;
  const leftValid = Number.isFinite(leftTime);
  const rightValid = Number.isFinite(rightTime);
  if (leftValid && rightValid && leftTime !== rightTime) {
    return rightTime - leftTime;
  }
  if (leftValid !== rightValid) return leftValid ? -1 : 1;
  return left.name.localeCompare(right.name, "de-DE");
};

/**
 * Liest die NDJSON-Antwort von `/api/campai/contacts` Zeile für Zeile und
 * meldet jede Campai-Seite, sobald sie ankommt.
 */
const streamContacts = async (
  filter: ContactFilter,
  status: StatusFilter,
  signal: AbortSignal,
  onPage: (rows: CampaiContactRow[]) => void,
) => {
  const query = new URLSearchParams({ status });
  if (filter !== "all") query.set("type", filter);
  const response = await fetch(`/api/campai/contacts?${query}`, { signal });
  if (!response.ok || !response.body) {
    const data = (await response.json().catch(() => ({}))) as {
      error?: string;
    };
    throw new Error(data.error ?? "Campai-Kontakte konnten nicht geladen werden.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  const handleLine = (line: string) => {
    if (!line.trim()) return;
    const message = JSON.parse(line) as {
      contacts?: CampaiContactRow[];
      error?: string;
    };
    if (message.error) throw new Error(message.error);
    if (message.contacts) onPage(message.contacts);
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    lines.forEach(handleLine);
  }
  handleLine(buffer + decoder.decode());
};

// Die Nummer, die zum gewählten Typ gehört — unter „Alle“ die erste vorhandene.
const contactNumberFor = (contact: CampaiContactRow, filter: ContactFilter) =>
  filter === "all"
    ? (contact.contactNumbers.member ??
      Object.values(contact.contactNumbers)[0] ??
      null)
    : (contact.contactNumbers[filter] ?? null);

const SkeletonRows = ({
  count,
  columns,
}: {
  count: number;
  columns: number;
}) => (
  <>
    {Array.from({ length: count }).map((_, index) => (
      <tr key={`skeleton-${index}`} className="animate-pulse">
        {Array.from({ length: columns }).map((__, column) => (
          <td key={column} className="px-3.5 py-3">
            <div
              className="h-4 bg-muted"
              style={{ width: `${45 + ((index * 7 + column * 13) % 50)}%` }}
            />
          </td>
        ))}
      </tr>
    ))}
  </>
);

const contactEmails = (contact: CampaiContactRow) =>
  [contact.email, ...contact.alternativeEmails].filter(
    (address, index, list): address is string =>
      Boolean(address) && list.indexOf(address) === index,
  );

const hasAccount = (contact: CampaiContactRow) =>
  contact.inviteStatus === "active" || contact.inviteStatus === "invited";

/**
 * Die Adressen in der E-Mail-Spalte. Hat der Kontakt noch kein Konto und
 * mehrere Adressen, wird hier gewählt, wohin die Einladung geht — so bleibt
 * die Taste in der Einladungsspalte an ihrem Platz.
 */
const EmailCell = ({
  contact,
  selectedEmail,
  onSelect,
}: {
  contact: CampaiContactRow;
  selectedEmail: string;
  onSelect: (email: string) => void;
}) => {
  const emails = contactEmails(contact);

  if (!hasAccount(contact) && emails.length > 1) {
    return (
      <NativeSelect
        aria-label="Adresse für die Einladung"
        title="Adresse für die Einladung"
        value={selectedEmail}
        onChange={(event) => onSelect(event.target.value)}
        className="min-w-48"
      >
        {emails.map((address) => (
          <option key={address} value={address}>
            {address}
            {address === contact.email ? "" : " (alternativ)"}
          </option>
        ))}
      </NativeSelect>
    );
  }

  if (emails.length === 0) {
    return <span className="text-muted-foreground">—</span>;
  }

  return (
    <>
      {emails.map((address) => (
        <a
          key={address}
          href={`mailto:${address}`}
          className={`block hover:underline${
            address === contact.email ? "" : " text-muted-foreground"
          }`}
          title={
            address === contact.email
              ? undefined
              : "Alternative Adresse aus Campai"
          }
        >
          {address}
        </a>
      ))}
    </>
  );
};

const InviteCell = ({
  contact,
  selectedEmail,
}: {
  contact: CampaiContactRow;
  selectedEmail: string;
}) => {
  const [state, setState] = useState<InviteState>({ status: "idle" });
  const emails = contactEmails(contact);

  // Hängt schon ein Konto oder eine Einladung an einer Adresse, geht der Link
  // genau dorthin — der Endpoint schickt dann den Link zum Passwort-Setzen.
  const targetEmail = hasAccount(contact)
    ? (contact.accountEmail ?? emails[0] ?? "")
    : selectedEmail;

  if (emails.length === 0) {
    return (
      <span className="knglmrt-num text-muted-foreground">
        Keine Mailadresse
      </span>
    );
  }

  const send = async () => {
    setState({ status: "loading" });
    try {
      await fetchJson("/api/admin/contacts/invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactId: contact.id, email: targetEmail }),
      });
      setState({ status: "sent", message: targetEmail });
    } catch (caught) {
      setState({
        status: "error",
        message:
          caught instanceof Error
            ? caught.message
            : "Link konnte nicht gesendet werden.",
      });
    }
  };

  if (state.status === "sent") {
    return (
      <span
        className="knglmrt-num inline-flex items-center gap-1 whitespace-nowrap font-medium text-foreground/80"
        title={state.message ? `Gesendet an ${state.message}` : undefined}
      >
        <FontAwesomeIcon icon={faCheck} />
        Gesendet
        {emails.length > 1 && state.message ? ` · ${state.message}` : null}
      </span>
    );
  }

  const error =
    state.status === "error" && state.message ? (
      <span className="knglmrt-num block whitespace-normal text-destructive">
        {state.message}
      </span>
    ) : null;

  // Ob Konto oder offene Einladung, zeigt die Status-Spalte — hier nur die
  // Handlung. Datum und Adresse stehen im Tooltip.
  if (hasAccount(contact)) {
    const invitedAt = formatInvitedAt(contact.invitedAt);
    const hint = [
      `Link zum Anmelden erneut an ${targetEmail} senden`,
      contact.inviteStatus === "invited" && invitedAt
        ? `eingeladen am ${invitedAt}`
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <div className="space-y-1">
        <Button
          kind="ghost"
          size="chip"
          icon={faRotateRight}
          loading={state.status === "loading"}
          onClick={() => {
            void send();
          }}
          title={hint}
        >
          Link erneut senden
        </Button>
        {error}
      </div>
    );
  }

  return (
    <div className="space-y-1">
      <Button
        kind="secondary"
        size="chip"
        icon={faPaperPlane}
        loading={state.status === "loading"}
        onClick={() => {
          void send();
        }}
        title={`Einladung an ${targetEmail} senden`}
      >
        Einladen
      </Button>
      {error}
    </div>
  );
};

const ContactRow = ({
  contact,
  filter,
  showMembership,
  showTypes,
}: {
  contact: CampaiContactRow;
  filter: ContactFilter;
  showMembership: boolean;
  showTypes: boolean;
}) => {
  const [selectedEmail, setSelectedEmail] = useState(
    () => contactEmails(contact)[0] ?? "",
  );
  const joined = formatJoinedDate(contact.entryAt);
  const balance = formatBalance(contact.balance);
  const isNegative = contact.balance !== null && contact.balance < 0;

  return (
    <Tr interactive>
      <Td className="knglmrt-num whitespace-nowrap">
        {contactNumberFor(contact, filter) ?? "—"}
      </Td>
      <Td className="font-semibold">{contact.name}</Td>
      {showTypes ? (
        <Td>
          <div className="flex flex-wrap gap-1">
            {contact.types.map((type) => (
              <Badge key={type} tone="neutral">
                {TYPE_LABELS[type] ?? type}
              </Badge>
            ))}
          </div>
        </Td>
      ) : null}
      <Td>
        <EmailCell
          contact={contact}
          selectedEmail={selectedEmail}
          onSelect={setSelectedEmail}
        />
      </Td>
      <Td
        className={`knglmrt-num text-right${
          isNegative ? " text-destructive" : ""
        }`}
      >
        {balance ?? "—"}
      </Td>
      <Td>
        {contact.tags.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="flex flex-wrap gap-1">
            {contact.tags.map((tag) => (
              <Badge key={tag} tone="neutral">
                {tag}
              </Badge>
            ))}
          </div>
        )}
      </Td>
      {showMembership ? <Td className="knglmrt-num">{joined ?? "—"}</Td> : null}
      <Td className="whitespace-nowrap">
        <StatusBadge status={contact.inviteStatus} />
      </Td>
      <Td className="whitespace-nowrap">
        <InviteCell contact={contact} selectedEmail={selectedEmail} />
      </Td>
    </Tr>
  );
};

const ContactTable = ({
  rows,
  filter,
  isLoading,
}: {
  rows: CampaiContactRow[];
  filter: ContactFilter;
  isLoading: boolean;
}) => {
  const showMembership = filter === "member" || filter === "all";
  const showTypes = filter === "all";
  const columns = 7 + (showMembership ? 1 : 0) + (showTypes ? 1 : 0);

  return (
    <Table>
      <THead>
        <Th>Nr.</Th>
        <Th>Name</Th>
        {showTypes ? <Th>Typ</Th> : null}
        <Th>E-Mail</Th>
        <Th className="text-right">Saldo</Th>
        <Th>Tags</Th>
        {showMembership ? <Th>Beigetreten</Th> : null}
        <Th>Status</Th>
        <Th>Einladung</Th>
      </THead>
      <TBody>
        {rows.map((contact) => (
          <ContactRow
            key={contact.id}
            contact={contact}
            filter={filter}
            showMembership={showMembership}
            showTypes={showTypes}
          />
        ))}
        {isLoading ? (
          <SkeletonRows count={rows.length === 0 ? 8 : 2} columns={columns} />
        ) : null}
      </TBody>
    </Table>
  );
};

export default function AdminContactsPage() {
  const [filter, setFilter] = useState<ContactFilter>("member");
  const [status, setStatus] = useState<StatusFilter>("active");
  const [lists, setLists] = useState<Partial<Record<ListKey, ListState>>>({});
  const [searchTerm, setSearchTerm] = useState("");
  const controllers = useRef(new Map<ListKey, AbortController>());

  // Startet den Stream für eine Kombination, ohne den Zustand vorher
  // anzufassen — „kein Eintrag“ gilt schon als „lädt“.
  const startStream = useCallback(
    (type: ContactFilter, state: StatusFilter) => {
      const key: ListKey = `${type}:${state}`;
      controllers.current.get(key)?.abort();
      const controller = new AbortController();
      controllers.current.set(key, controller);

      const update = (next: (current: ListState) => ListState) => {
        if (controller.signal.aborted) return;
        setLists((current) => ({
          ...current,
          [key]: next(current[key] ?? { rows: [], status: "loading" }),
        }));
      };

      streamContacts(type, state, controller.signal, (page) =>
        update((current) => ({
          ...current,
          rows: [...current.rows, ...page].sort(compareContacts),
        })),
      )
        .then(() => update((current) => ({ ...current, status: "done" })))
        .catch((caught: unknown) =>
          update((current) => ({
            ...current,
            status: "error",
            error:
              caught instanceof Error
                ? caught.message
                : "Campai-Kontakte konnten nicht geladen werden.",
          })),
        );
    },
    [],
  );

  // Jede Kombination wird beim ersten Öffnen geladen und bleibt im Speicher.
  const ensureLoaded = useCallback(
    (type: ContactFilter, state: StatusFilter) => {
      const controller = controllers.current.get(`${type}:${state}`);
      if (!controller || controller.signal.aborted) startStream(type, state);
    },
    [startStream],
  );

  const reload = () => {
    const key: ListKey = `${filter}:${status}`;
    setLists((current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
    startStream(filter, status);
  };

  const selectFilter = (next: ContactFilter) => {
    setFilter(next);
    ensureLoaded(next, status);
  };

  const selectStatus = (next: StatusFilter) => {
    setStatus(next);
    ensureLoaded(filter, next);
  };

  useEffect(() => {
    ensureLoaded("member", "active");
    const active = controllers.current;
    return () => active.forEach((controller) => controller.abort());
  }, [ensureLoaded]);

  const list = lists[`${filter}:${status}`];
  const isLoading = !list || list.status === "loading";
  const rows = useMemo(() => list?.rows ?? [], [list]);

  const filteredRows = useMemo(() => {
    const needle = searchTerm.trim().toLocaleLowerCase("de-DE");
    if (!needle) return rows;
    return rows.filter((contact) =>
      [
        contact.name,
        contact.email ?? "",
        contact.alternativeEmails.join(" "),
        Object.values(contact.contactNumbers).join(" "),
        contact.tags.join(" "),
      ]
        .join(" ")
        .toLocaleLowerCase("de-DE")
        .includes(needle),
    );
  }, [rows, searchTerm]);

  const countLabel = searchTerm.trim()
    ? `${filteredRows.length} von ${rows.length}`
    : `${rows.length}`;

  return (
    <div className="space-y-6">
      <SubPageTitle
        ressort="admin"
        title="Kontakte"
        subTitle="Alle Kontakte aus Campai, nach Typ gefiltert."
      />

      <div className="space-y-3">
        {/* Eine Zeile: Typ, Status, Suche (füllt den Rest), Aktualisieren.
            Wird die Seite zu schmal, bricht die Suche als Erstes um. */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="max-w-full overflow-x-auto">
            <SegmentedControl
              value={filter}
              options={FILTERS}
              onChange={selectFilter}
              tone="ink"
              size="medium"
              segmentClassName={FILTER_SEGMENT_CLASS_NAME}
            />
          </div>
          <SegmentedControl
            value={status}
            options={STATUS_FILTERS}
            onChange={selectStatus}
            tone="ink"
            size="medium"
            segmentClassName={FILTER_SEGMENT_CLASS_NAME}
          />
          <SearchField
            className="h-11 min-w-56 flex-1"
            value={searchTerm}
            placeholder="Name, Nummer oder Tag"
            onChange={(event) => setSearchTerm(event.target.value)}
            onClear={() => setSearchTerm("")}
          />
          <Button
            kind="quiet"
            size="small"
            iconOnly
            icon={faRotateRight}
            disabled={isLoading}
            onClick={reload}
            aria-label="Aktualisieren"
            title="Aktualisieren"
          />
        </div>

        <p
          className="knglmrt-num inline-flex items-center gap-2 text-muted-foreground"
          aria-live="polite"
        >
          {isLoading ? (
            <FontAwesomeIcon icon={faSpinner} className="animate-spin" />
          ) : null}
          {isLoading && rows.length === 0
            ? "Lädt …"
            : `${countLabel} ${isLoading ? "bisher" : "Kontakte"}`}
        </p>
      </div>

      {list?.status === "error" ? (
        <Notice tone="rosa">{list.error}</Notice>
      ) : null}

      {!isLoading && filteredRows.length === 0 ? (
        <div className="knglmrt-border bg-card p-6 text-muted-foreground">
          {searchTerm.trim()
            ? "Keine Treffer für die Suche."
            : status === "inactive"
              ? "Keine inaktiven Kontakte dieses Typs."
              : "Keine Kontakte dieses Typs."}
        </div>
      ) : (
        <ContactTable rows={filteredRows} filter={filter} isLoading={isLoading} />
      )}
    </div>
  );
}
