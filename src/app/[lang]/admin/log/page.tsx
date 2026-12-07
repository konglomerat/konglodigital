import type { Metadata } from "next";

import Badge, { type BadgeTone } from "@/components/knglmrt/Badge";
import Button from "@/components/knglmrt/Button";
import {
  Table,
  TableEmpty,
  TBody,
  Td,
  THead,
  Th,
  Tr,
} from "@/components/knglmrt/Table";
import {
  ACTIVITY_AREAS,
  type ActivityRow,
  type ActivityStatus,
  listActivity,
} from "@/lib/activity-log";

import SubPageTitle from "../SubPageTitle";

export const metadata: Metadata = {
  title: "Log",
};

export const dynamic = "force-dynamic";

const PAGE_SIZE = 100;

const STATUS_LABEL: Record<ActivityStatus, string> = {
  ok: "OK",
  warning: "Warnung",
  error: "Fehler",
};

const STATUS_TONE: Record<ActivityStatus, BadgeTone> = {
  ok: "gebucht",
  warning: "wartet",
  error: "offen",
};

const formatTime = (value: string) =>
  new Intl.DateTimeFormat("de-DE", {
    dateStyle: "short",
    timeStyle: "medium",
    timeZone: "Europe/Berlin",
  }).format(new Date(value));

const areaLabel = (area: string) =>
  ACTIVITY_AREAS[area as keyof typeof ACTIVITY_AREAS] ?? area;

const single = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

const hrefWith = (
  current: Record<string, string | undefined>,
  patch: Record<string, string | undefined>,
) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries({ ...current, ...patch })) {
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `?${query}` : "?";
};

function FilterLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Button
      href={href}
      size="chip"
      kind={active ? "admin" : "quiet"}
      aria-current={active ? "true" : undefined}
    >
      {children}
    </Button>
  );
}

function Detail({ row }: { row: ActivityRow }) {
  if (!row.detail && !row.campaiRef) return null;
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-muted-foreground">Details</summary>
      {row.campaiRef ? (
        <p className="m-0 mt-1">
          Campai-ID: <code className="font-mono text-[length:var(--ui-size-num)]">{row.campaiRef}</code>
        </p>
      ) : null}
      {row.detail ? (
        <pre className="mt-1 max-h-96 overflow-auto whitespace-pre-wrap break-all bg-muted p-2 font-mono text-[length:var(--ui-size-num)]">
          {JSON.stringify(row.detail, null, 2)}
        </pre>
      ) : null}
    </details>
  );
}

export default async function ActivityLogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const status = single(params.status) === "problems" ? "problems" : undefined;
  const areaParam = single(params.area);
  const area = areaParam && areaParam in ACTIVITY_AREAS ? areaParam : undefined;
  const before = single(params.before);
  const current = { status, area };

  const rows = await listActivity({ status, area, before, limit: PAGE_SIZE }).catch(
    (error) => {
      console.error("[activity-log] Laden fehlgeschlagen", error);
      return null;
    },
  );
  const last = rows && rows.length === PAGE_SIZE ? rows[rows.length - 1] : null;

  return (
    <div className="flex flex-col gap-6">
      <SubPageTitle
        ressort="admin"
        title="Log"
        subTitle="Was in Verwaltung und Selfservice passiert ist und ob es in Campai ankam."
      />

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <FilterLink href={hrefWith(current, { status: undefined })} active={!status}>
            Alle
          </FilterLink>
          <FilterLink
            href={hrefWith(current, { status: "problems" })}
            active={status === "problems"}
          >
            Nur Probleme
          </FilterLink>
        </div>
        <div className="flex flex-wrap gap-2">
          <FilterLink href={hrefWith(current, { area: undefined })} active={!area}>
            Alle Bereiche
          </FilterLink>
          {Object.entries(ACTIVITY_AREAS).map(([key, label]) => (
            <FilterLink
              key={key}
              href={hrefWith(current, { area: key })}
              active={area === key}
            >
              {label}
            </FilterLink>
          ))}
        </div>
      </div>

      {rows ? (
        <Table>
          <THead>
            <Th>Zeit</Th>
            <Th>Person</Th>
            <Th>Bereich</Th>
            <Th>Was</Th>
            <Th>Status</Th>
          </THead>
          <TBody>
            {rows.length === 0 ? (
              <TableEmpty colSpan={5}>Keine Einträge.</TableEmpty>
            ) : (
              rows.map((row) => (
                <Tr key={row.id}>
                  <Td className="whitespace-nowrap">{formatTime(row.createdAt)}</Td>
                  <Td>{row.actorName ?? "—"}</Td>
                  <Td className="whitespace-nowrap">{areaLabel(row.area)}</Td>
                  <Td>
                    {row.summary}
                    <Detail row={row} />
                  </Td>
                  <Td>
                    <Badge tone={STATUS_TONE[row.status] ?? "neutral"}>
                      {STATUS_LABEL[row.status] ?? row.status}
                    </Badge>
                  </Td>
                </Tr>
              ))
            )}
          </TBody>
        </Table>
      ) : (
        <p className="m-0 text-primary">
          Das Log ließ sich nicht laden. Ist die Supabase-Migration „activity_log“
          angewendet?
        </p>
      )}

      <div className="flex gap-2">
        {before ? (
          <FilterLink href={hrefWith(current, { before: undefined })} active={false}>
            Zu den neuesten
          </FilterLink>
        ) : null}
        {last ? (
          <FilterLink href={hrefWith(current, { before: last.createdAt })} active={false}>
            Ältere laden
          </FilterLink>
        ) : null}
      </div>
    </div>
  );
}
