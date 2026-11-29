// Die Steckbrief-Leiste unter dem Kopf. Sie zeigt die Sidebar-Blöcke der
// Seite (CMS-Reiter „Sidebar“) als knappe Einträge: Ort, Kontakt, Hinweis,
// nächste Termine. Jeder Eintrag hat höchstens drei Zeilen – Label, Inhalt,
// Link oder Beschreibung –, und jede Zeile endet bei Überlänge mit „…“.
// Andere Blocktypen behalten ihren Renderer.
import { Suspense, type ReactNode } from "react";

import { localizePathname } from "@/i18n/config";
import { getServerI18n } from "@/i18n/server";
import { getInventoryPlaceIdentifier } from "@/lib/inventory-place";
import { loadInventoryPlace } from "@/lib/inventory-place-server";
import {
  resolvePayloadLinkHref,
  type PayloadBlock,
  type PayloadRichText,
  type PayloadRichTextNode,
} from "@/lib/payload-cms";
import { buildResourcePath } from "@/lib/resource-pretty-title";
import { filterWerkbereichEvents } from "@/lib/werkbereich-calendar";

import { getUpcomingEvents } from "../calendar/calendar-data";
import { getPointFeatures } from "../resources/map-features";
import { formatDate, formatTimeRange } from "../verein/VereinCalendar";
import { ArrowLink } from "./SectionBlocks";

const lineClass = "min-w-0 overflow-hidden text-ellipsis whitespace-nowrap";

/** Eine Zeile der Leiste; Text wird bei Überlänge mit „…“ abgeschnitten. */
function Line({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <span className={`${lineClass} ${className}`} title={typeof children === "string" ? children : undefined}>
      {children}
    </span>
  );
}

function Fact({ label, value, detail }: { label: string; value: ReactNode; detail?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 py-4 md:py-5">
      <Line className="knglmrt-label">{label}</Line>
      {value}
      {detail ?? null}
    </div>
  );
}

const Value = ({ children }: { children: ReactNode }) => <Line className="font-bold">{children}</Line>;
const Muted = ({ children }: { children: ReactNode }) => <Line className="text-muted-foreground">{children}</Line>;
const LinkLine = ({ href, newTab, children }: { href: string; newTab?: boolean | null; children: ReactNode }) => (
  <ArrowLink href={href} newTab={newTab} className={`block ${lineClass}`}>
    {children}
  </ArrowLink>
);

/** Fließtext je Absatz, ohne Formatierung – für die einzeiligen Einträge. */
function richTextLines(data?: PayloadRichText | null): string[] {
  const text = (node: PayloadRichTextNode): string =>
    node.type === "linebreak" ? " " : (node.text ?? "") + (node.children ?? []).map(text).join("");
  return (data?.root?.children ?? []).map((node) => text(node).replace(/\s+/g, " ").trim()).filter(Boolean);
}

/** „Offene Werkstatt: jeden Mittwoch“ unter dem Label „Offene Werkstatt“ → „jeden Mittwoch“. */
const withoutLabel = (line: string, label: string) => {
  const prefix = `${label.toLowerCase()}:`;
  return line.toLowerCase().startsWith(prefix) ? line.slice(prefix.length).trim() : line;
};

async function PlaceFact({ label, identifier, detail }: { label: string; identifier: string; detail?: ReactNode }) {
  const [place, { locale }] = await Promise.all([loadInventoryPlace(identifier), getServerI18n()]);
  if (!place) return <Fact label={label} value={<Muted>Der Ort ist gerade nicht verfügbar.</Muted>} detail={detail} />;
  const point = getPointFeatures(place.mapFeatures)[0]?.point;
  return (
    <Fact
      label={label}
      value={
        <Line className="font-bold">
          <a href={localizePathname(buildResourcePath(place), locale)} className="text-foreground no-underline hover:text-primary">
            {place.name}
          </a>
        </Line>
      }
      detail={
        point ? (
          <LinkLine href={`https://www.google.com/maps?q=${point[1]},${point[0]}`} newTab>
            Route planen
          </LinkLine>
        ) : (
          detail
        )
      }
    />
  );
}

async function NextEventLine({ werkbereich }: { werkbereich?: string }) {
  let event;
  try {
    event = filterWerkbereichEvents(await getUpcomingEvents(60), werkbereich)[0];
  } catch {
    return <Muted>Gerade nicht abrufbar</Muted>;
  }
  if (!event) return <Muted>Nichts angekündigt</Muted>;
  return (
    <Line className="font-bold">
      <span title={event.summary}>
        {formatDate(event.start)} · {formatTimeRange(event)}
      </span>
    </Line>
  );
}

function ContactFact({ block }: { block: PayloadBlock }) {
  const label = block.heading || "Kontakt";
  const intro = richTextLines(block.introContent).map((line) => line.replace(/:$/, ""));
  const address = (block.address ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const links = (block.links ?? []).flatMap((entry) => {
    const href = resolvePayloadLinkHref(entry.link);
    return href && entry.link?.label ? [{ href, label: entry.link.label, newTab: entry.link.newTab }] : [];
  });

  // Links in der Reihenfolge, in der sie Platz in der Leiste bekommen.
  const actions: ReactNode[] = [
    ...(block.email
      ? [
          <a key="email" href={`mailto:${block.email}`} className={`block ${lineClass} knglmrt-num font-bold text-primary no-underline`} title={block.email}>
            {block.email}
          </a>,
        ]
      : []),
    ...(block.phone
      ? [
          <a key="phone" href={`tel:${block.phone.replace(/[^+\d]/g, "")}`} className={`block ${lineClass} knglmrt-num font-bold text-primary no-underline`}>
            {block.phone}
          </a>,
        ]
      : []),
    ...links.map((link) => (
      <LinkLine key={link.href} href={link.href} newTab={link.newTab}>
        {link.label}
      </LinkLine>
    )),
  ];
  const texts = [...address, ...intro];

  const place = getInventoryPlaceIdentifier(block.mapUrl);
  if (place) {
    const detail = actions[0] ?? (texts[0] ? <Muted>{texts[0]}</Muted> : undefined);
    return (
      <Suspense fallback={<Fact label={label} value={<Muted>Ort wird geladen …</Muted>} detail={detail} />}>
        <PlaceFact label={label} identifier={place} detail={detail} />
      </Suspense>
    );
  }

  // Ohne Ort: der erste Text trägt den Eintrag, darunter der erste Link –
  // gibt es keinen Text, rückt der Link nach oben.
  const [first, ...rest] = texts;
  if (first) {
    return (
      <Fact
        label={label}
        value={<Value>{first}</Value>}
        detail={actions[0] ?? (rest[0] ? <Muted>{rest[0]}</Muted> : undefined)}
      />
    );
  }
  if (!actions.length) return null;
  return <Fact label={label} value={actions[0]} detail={actions[1]} />;
}

export default function WerkbereichFact({
  block,
  werkbereich,
  fallback,
}: {
  block: PayloadBlock;
  werkbereich?: string;
  fallback: ReactNode;
}) {
  switch (block.blockType) {
    case "contact":
      return <ContactFact block={block} />;
    case "content": {
      const label = block.blockName || "Hinweis";
      const [first, second] = (block.columns ?? [])
        .flatMap((column) => richTextLines(column.richText))
        .map((line) => withoutLabel(line, label));
      if (!first) return null;
      return <Fact label={label} value={<Value>{first}</Value>} detail={second ? <Muted>{second}</Muted> : undefined} />;
    }
    case "appSlot":
      if (block.slot === "calendarUpcoming") {
        return (
          <Fact
            label={block.blockName || "Nächste Termine"}
            value={
              <Suspense fallback={<Muted>Termine werden geladen …</Muted>}>
                <NextEventLine werkbereich={werkbereich} />
              </Suspense>
            }
            detail={<LinkLine href="/calendar">Alle Termine</LinkLine>}
          />
        );
      }
      return <div className="col-span-full">{fallback}</div>;
    default:
      return <div className="col-span-full">{fallback}</div>;
  }
}
