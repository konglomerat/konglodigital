// Die CMS-Blöcke als Sektionen im Stil des Entwurfs „Werkbereichsseiten“.
// Jede Sektion läuft über die volle Breite der Inhaltsspalte, der Text hält
// sich an 1040px. Hintergrund nur aus drei Stufen: weiß, Bereichs-Tint oder
// Terrazzo-Grund des Bereichs. Blöcke ohne eigene Sektionsfassung behalten
// ihren bisherigen Renderer (`fallback`) und bekommen nur die Sektion.
import { Suspense, type ReactNode } from "react";

import Face from "@/components/knglmrt/Face";
import {
  resolvePayloadLinkHref,
  resolvePayloadMediaUrl,
  type PayloadBlock,
  type PayloadLink,
  type PayloadMedia,
  type PayloadRecord,
  type PayloadRichText as PayloadRichTextData,
  type PayloadRichTextNode,
} from "@/lib/payload-cms";
import { filterWerkbereichEvents } from "@/lib/werkbereich-calendar";
import { WERKBEREICH_GROUND, type WerkbereichTone } from "@/lib/werkbereiche";

import { getUpcomingEvents } from "../calendar/calendar-data";
import { formatDate, formatTimeRange } from "../verein/VereinCalendar";
import CmsButton from "./CmsButton";
import InventoryBlock from "./InventoryBlock";
import PayloadRichText from "./PayloadRichText";

export type SectionTone = "plain" | "tint" | "ground";

export function CmsSection({
  tone = "plain",
  pageTone = "rosa",
  children,
}: {
  tone?: SectionTone;
  pageTone?: WerkbereichTone;
  children: ReactNode;
}) {
  const background =
    tone === "tint" ? "werk-tint" : tone === "ground" ? `${WERKBEREICH_GROUND[pageTone]} werk-ground-soft` : "";
  return (
    <section className={`px-4 py-10 md:px-12 md:py-14 ${background}`}>
      <div className="werk-section-body max-w-[1040px]">{children}</div>
    </section>
  );
}

/** Einleitung einer Sektion: Überschrift (h2 aus dem Rich Text) und Absatz. */
function SectionIntro({ data }: { data?: PayloadRichTextData | null }) {
  if (!data) return null;
  return <PayloadRichText data={data} className="mb-7 max-w-[680px]" />;
}

/** Textlink mit Pfeil — so führen alle Sektionen weiter. */
export function ArrowLink({
  href,
  children,
  newTab,
  className = "",
}: {
  href: string;
  children: ReactNode;
  newTab?: boolean | null;
  className?: string;
}) {
  return (
    <a
      href={href}
      target={newTab ? "_blank" : undefined}
      rel={newTab ? "noreferrer" : undefined}
      className={`font-bold text-primary no-underline hover:text-[var(--ui-action-hover)] ${className}`}
    >
      {children} →
    </a>
  );
}

type Card = PayloadRecord & {
  eyebrow?: string | null;
  title?: string | null;
  description?: PayloadRichTextData | null;
  media?: PayloadMedia | string | number | null;
  enableLink?: boolean | null;
  link?: PayloadLink | null;
};

const getMedia = (value: unknown): PayloadMedia | null =>
  value && typeof value === "object" ? (value as PayloadMedia) : null;

const GRID_COLUMNS = {
  "2": "sm:grid-cols-2",
  "3": "sm:grid-cols-2 lg:grid-cols-3",
  "4": "sm:grid-cols-2 lg:grid-cols-4",
} as const;

/** Ganze Kachel als Link, sonst ein schlichtes article. */
function Tile({
  href,
  newTab,
  className,
  children,
}: {
  href: string | null;
  newTab?: boolean | null;
  className: string;
  children: ReactNode;
}) {
  if (!href) return <article className={className}>{children}</article>;
  return (
    <a
      href={href}
      target={newTab ? "_blank" : undefined}
      rel={newTab ? "noreferrer" : undefined}
      className={`${className} focus-visible:outline-none`}
    >
      {children}
    </a>
  );
}

/**
 * Karten-Raster in drei Fassungen, je nach Inhalt:
 * mit Bildern → Ausstattungs-Karten, nur Links → Linkliste,
 * sonst → weiße Karten auf Tint.
 */
function CardGridSection({ block, pageTone }: { block: PayloadBlock; pageTone: WerkbereichTone }) {
  const cards = (block.cards ?? []) as Card[];
  const hrefOf = (card: Card) => (card.enableLink ? resolvePayloadLinkHref(card.link) : null);
  const withMedia = cards.some((card) => resolvePayloadMediaUrl(getMedia(card.media)?.url));
  const onlyLinks = !withMedia && cards.length > 0 && cards.every((card) => hrefOf(card));
  const columns = GRID_COLUMNS[block.columnCount ?? "3"];

  if (withMedia) {
    return (
      <CmsSection pageTone={pageTone}>
        <SectionIntro data={block.introContent} />
        {/* Ausstattung: kleine Kacheln, so viele nebeneinander wie Platz haben. */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(210px,1fr))]">
          {cards.map((card, index) => {
            const media = getMedia(card.media);
            const src = resolvePayloadMediaUrl(media?.url);
            const href = hrefOf(card);
            return (
              <Tile
                key={String(card.id ?? index)}
                href={href}
                newTab={card.link?.newTab}
                className="group relative flex min-w-0 flex-col border border-foreground bg-card text-foreground no-underline"
              >
                {/* Hover wie im Inventar: pinke 3px-Kante über der Kachel. */}
                {href ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-px z-10 opacity-0 shadow-[inset_0_0_0_3px_var(--primary)] transition-opacity duration-200 ease-[cubic-bezier(.2,0,0,1)] group-hover:opacity-100 group-focus-visible:opacity-100"
                  />
                ) : null}
                <div className="aspect-[4/3] overflow-hidden border-b border-foreground bg-muted">
                  {src ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={src} alt={media?.alt ?? ""} loading="lazy" className="h-full w-full object-cover" />
                  ) : null}
                </div>
                <div className="flex flex-1 flex-col gap-1 px-3.5 pb-3.5 pt-2.5">
                  {card.eyebrow ? (
                    <span className="knglmrt-label text-muted-foreground">{card.eyebrow}</span>
                  ) : null}
                  <h3 className="font-bold [overflow-wrap:anywhere]">{card.title}</h3>
                  {href ? (
                    <span className="mt-auto pt-1 font-bold text-primary opacity-0 transition-opacity duration-200 group-hover:opacity-100 group-focus-visible:opacity-100">
                      {card.link?.label || "Mehr erfahren"} →
                    </span>
                  ) : null}
                </div>
              </Tile>
            );
          })}
        </div>
      </CmsSection>
    );
  }

  if (onlyLinks) {
    return (
      <CmsSection pageTone={pageTone}>
        <SectionIntro data={block.introContent} />
        <LinkRows
          items={cards.map((card) => ({
            href: hrefOf(card)!,
            title: card.title ?? card.link?.label ?? "",
            text: card.description ? <PayloadRichText data={card.description} /> : null,
            newTab: card.link?.newTab,
          }))}
        />
      </CmsSection>
    );
  }

  return (
    <CmsSection tone="tint" pageTone={pageTone}>
      <SectionIntro data={block.introContent} />
      <div className={`grid gap-3 ${columns}`}>
        {cards.map((card, index) => {
          const href = hrefOf(card);
          return (
            <article key={String(card.id ?? index)} className="flex min-w-0 flex-col gap-2.5 bg-card p-6">
              {card.eyebrow ? (
                <span className="knglmrt-label text-muted-foreground">{card.eyebrow}</span>
              ) : null}
              <h3 className="knglmrt-card-title">{card.title}</h3>
              <PayloadRichText data={card.description} />
              {href ? (
                <ArrowLink href={href} newTab={card.link?.newTab} className="mt-auto pt-2">
                  {card.link?.label || "Mehr erfahren"}
                </ArrowLink>
              ) : null}
            </article>
          );
        })}
      </div>
    </CmsSection>
  );
}

/** Zeilen mit Titel, pinkem Pfeil und Unterzeile — für Weiterführendes. */
function LinkRows({
  items,
}: {
  items: Array<{ href: string; title: string; text?: ReactNode; newTab?: boolean | null; download?: string }>;
}) {
  return (
    <div className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item, index) => (
        <a
          key={`${item.href}-${index}`}
          href={item.href}
          target={item.newTab ? "_blank" : undefined}
          rel={item.newTab ? "noreferrer" : undefined}
          download={item.download}
          className="group flex min-w-0 flex-col gap-1 border-t border-foreground py-4 text-foreground no-underline"
        >
          <span className="flex justify-between gap-3 font-bold group-hover:text-primary">
            <span className="min-w-0 [overflow-wrap:anywhere]">{item.title}</span>
            <span aria-hidden="true" className="text-primary">→</span>
          </span>
          {item.text ? <span className="text-muted-foreground">{item.text}</span> : null}
        </a>
      ))}
    </div>
  );
}

function DownloadsSection({ block, pageTone }: { block: PayloadBlock; pageTone: WerkbereichTone }) {
  const items = ((block.items ?? []) as Array<PayloadRecord & {
    label?: string | null;
    description?: string | null;
    file?: PayloadMedia | string | number | null;
    url?: string | null;
    newTab?: boolean | null;
  }>).flatMap((item) => {
    const file = getMedia(item.file);
    const href = resolvePayloadMediaUrl(file?.url) ?? safeHref(item.url);
    if (!href || !item.label) return [];
    return [{
      href,
      title: item.label,
      text: item.description || null,
      newTab: item.newTab,
      download: file?.filename ?? undefined,
    }];
  });
  if (!items.length) return null;
  return (
    <CmsSection pageTone={pageTone}>
      <SectionIntro data={block.introContent} />
      <LinkRows items={items} />
    </CmsSection>
  );
}

const safeHref = (value: string | null | undefined) => {
  const href = value?.trim();
  if (!href) return null;
  if (href.startsWith("/") || href.startsWith("#")) return href;
  try {
    const parsed = new URL(href);
    return ["http:", "https:", "mailto:", "tel:"].includes(parsed.protocol) ? parsed.toString() : null;
  } catch {
    return null;
  }
};

// Im Repo liegen elf der dreißig Gesichter; der Aufruf wählt daraus ein Paar.
const FACES = [3, 6, 17, 21, 5, 8, 2, 11, 19, 22, 4];
const hash = (value: string) => [...value].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7);

/** Der Aufruf: weißes Blatt mit rosa Kante, zwei Tasten, zwei Gesichter. */
function CallSection({ block, pageTone }: { block: PayloadBlock; pageTone: WerkbereichTone }) {
  const seed = hash(String(block.id ?? block.blockName ?? "aufruf"));
  const first = FACES[seed % FACES.length];
  const second = FACES[(seed + 4) % FACES.length];
  return (
    <CmsSection pageTone={pageTone}>
      <div className="werk-call flex flex-wrap-reverse items-center gap-x-10 gap-y-6 bg-card px-6 py-8 md:px-10 md:py-9">
        <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-3">
          <PayloadRichText data={block.richText} className="max-w-[56ch]" />
          {block.links?.length ? (
            <div className="mt-2 flex flex-wrap items-center gap-3">
              {block.links.map((entry, index) => (
                <CmsButton
                  key={`${entry.link?.label ?? "link"}-${index}`}
                  link={entry.link}
                  kind={index === 0 ? "emphasis" : "tertiary"}
                />
              ))}
            </div>
          ) : null}
        </div>
        <div aria-hidden="true" className="flex flex-none items-end text-foreground">
          <Face number={first} size={120} title="" />
          <Face number={second} size={90} flip title="" className="-ml-6" />
        </div>
      </div>
    </CmsSection>
  );
}

function AccordionSection({ block, pageTone }: { block: PayloadBlock; pageTone: WerkbereichTone }) {
  const items = (block.items ?? []) as Array<PayloadRecord & { title?: string | null; content?: PayloadRichTextData | null }>;
  return (
    <CmsSection pageTone={pageTone}>
      {block.heading ? <h2 className="mb-3">{block.heading}</h2> : null}
      <SectionIntro data={block.introContent} />
      <div className="border-t border-foreground">
        {items.map((item, index) => (
          <details key={String(item.id ?? index)} className="group border-b border-foreground">
            <summary className="flex cursor-pointer list-none items-baseline justify-between gap-4 py-4 font-bold marker:hidden hover:text-primary">
              {item.title}
              <span aria-hidden="true" className="font-[family-name:var(--font-num)] text-[length:var(--ui-size-section)] leading-none text-primary transition group-open:rotate-45">
                +
              </span>
            </summary>
            <PayloadRichText data={item.content} className="max-w-[64ch] pb-5 pr-10" />
          </details>
        ))}
      </div>
    </CmsSection>
  );
}

function ContentSection({ block, pageTone }: { block: PayloadBlock; pageTone: WerkbereichTone }) {
  const columns = block.columns ?? [];
  const span = { full: "lg:col-span-12", half: "lg:col-span-6", oneThird: "lg:col-span-4", twoThirds: "lg:col-span-8" } as const;
  return (
    <CmsSection pageTone={pageTone}>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {columns.map((column, index) => (
          <div
            key={column.id ?? index}
            className={`${span[column.size ?? "full"]} ${column.size === "full" || !column.size ? "max-w-[720px]" : ""}`}
          >
            <PayloadRichText data={column.richText} />
            {column.enableLink ? (
              <div className="mt-4">
                <CmsButton link={column.link} />
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </CmsSection>
  );
}

const CALENDAR_HREF = /^\/(?:[a-z]{2}\/)?calendar(?:[/?#]|$)/;

const plainText = (node: PayloadRichTextNode): string =>
  node.type === "linebreak" ? " " : (node.text ?? "") + (node.children ?? []).map(plainText).join("");

const richTextOf = (data: PayloadRichTextData, children: PayloadRichTextNode[]): PayloadRichTextData => ({
  ...data,
  root: { ...data.root, children },
});

async function UpcomingRows({ werkbereich }: { werkbereich?: string }) {
  let events;
  try {
    events = filterWerkbereichEvents(await getUpcomingEvents(90), werkbereich).slice(0, 3);
  } catch {
    return <p className="py-4 text-muted-foreground">Die Termine sind gerade nicht abrufbar.</p>;
  }
  if (!events.length) {
    return <p className="py-4 text-muted-foreground">Gerade ist nichts angekündigt.</p>;
  }
  return (
    <ul>
      {events.map((event) => (
        <li
          key={`${event.start.toISOString()}-${event.summary}`}
          className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline gap-3 border-b border-foreground py-3.5"
        >
          <span className="knglmrt-num font-bold">{formatDate(event.start)}</span>
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {formatTimeRange(event)} · {event.summary}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Der Einstieg: ein Aufruf mit Kalender-Link wird zur Sektion aus Text links
 * und den nächsten Terminen des Bereichs rechts. Eine Überschrift der Form
 * „Dein Einstieg: die offene Werkstatt“ teilt sich in Dachzeile und Titel,
 * der erste Absatz wird zum Lead.
 */
function EinstiegSection({
  block,
  pageTone,
  werkbereich,
  calendarLink,
}: {
  block: PayloadBlock;
  pageTone: WerkbereichTone;
  werkbereich?: string;
  calendarLink: { href: string; label: string; newTab?: boolean | null };
}) {
  const data = block.richText as PayloadRichTextData | null | undefined;
  const nodes = data?.root?.children ?? [];
  const headingIndex = nodes.findIndex((node) => node.type === "heading");
  const heading = headingIndex >= 0 ? plainText(nodes[headingIndex]).trim() : "";
  const [eyebrow, title] = heading.includes(":")
    ? [heading.slice(0, heading.indexOf(":")).trim(), heading.slice(heading.indexOf(":") + 1).trim()]
    : [null, heading];
  const body = nodes.filter((_, index) => index !== headingIndex);
  const leadIndex = body.findIndex((node) => node.type === "paragraph" && plainText(node).trim());
  const lead = leadIndex >= 0 ? body[leadIndex] : null;
  const rest = body.filter((_, index) => index !== leadIndex);
  const links = (block.links ?? []).filter((entry) => {
    const href = resolvePayloadLinkHref(entry.link);
    return !(href && CALENDAR_HREF.test(href));
  });

  return (
    <CmsSection pageTone={pageTone}>
      <div className="grid items-start gap-x-12 gap-y-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <div className="flex min-w-0 flex-col gap-4">
          {eyebrow ? <span className="knglmrt-label text-muted-foreground">{eyebrow}</span> : null}
          {title ? (
            <h2>{title.charAt(0).toLocaleUpperCase("de-DE") + title.slice(1)}</h2>
          ) : null}
          {data && lead ? <PayloadRichText data={richTextOf(data, [lead])} className="max-w-[60ch] font-bold" /> : null}
          {data && rest.length ? <PayloadRichText data={richTextOf(data, rest)} className="max-w-[60ch]" /> : null}
          {links.length ? (
            <div className="mt-2 flex flex-wrap gap-2.5">
              {links.map((entry, index) => (
                <CmsButton
                  key={`${entry.link?.label ?? "link"}-${index}`}
                  link={entry.link}
                  kind={index === 0 ? "primary" : "secondary"}
                />
              ))}
            </div>
          ) : null}
        </div>
        <aside className="werk-tint flex min-w-0 flex-col gap-3 p-6">
          <h3 className="knglmrt-label border-b border-foreground pb-3">Nächste Termine</h3>
          <Suspense fallback={<p className="py-4 text-muted-foreground">Termine werden geladen …</p>}>
            <UpcomingRows werkbereich={werkbereich} />
          </Suspense>
          <ArrowLink href={calendarLink.href} newTab={calendarLink.newTab} className="mt-1">
            {calendarLink.label === "Termine ansehen" || !calendarLink.label ? "Alle Termine im Kalender" : calendarLink.label}
          </ArrowLink>
        </aside>
      </div>
    </CmsSection>
  );
}

export default function SectionBlock({
  block,
  pageTone,
  heroMediaId,
  werkbereich,
  fallback,
}: {
  block: PayloadBlock;
  pageTone: WerkbereichTone;
  werkbereich?: string;
  /** Das Foto im Kopf — derselbe Medienblock erscheint nicht ein zweites Mal. */
  heroMediaId?: string | number | null;
  fallback: ReactNode;
}) {
  switch (block.blockType) {
    case "content":
      return <ContentSection block={block} pageTone={pageTone} />;
    case "cta": {
      const calendar = (block.links ?? [])
        .map((entry) => ({ href: resolvePayloadLinkHref(entry.link), link: entry.link }))
        .find(({ href }) => href && CALENDAR_HREF.test(href));
      if (calendar?.href) {
        return (
          <EinstiegSection
            block={block}
            pageTone={pageTone}
            werkbereich={werkbereich}
            calendarLink={{ href: calendar.href, label: calendar.link?.label ?? "", newTab: calendar.link?.newTab }}
          />
        );
      }
      return <CallSection block={block} pageTone={pageTone} />;
    }
    case "cardGrid":
      return <CardGridSection block={block} pageTone={pageTone} />;
    case "accordion":
      return <AccordionSection block={block} pageTone={pageTone} />;
    case "workshopInfo":
      // „Zugang & Nutzung“ gehört nicht mehr auf die Werkbereichsseiten;
      // Zugang steht im Einstieg und in der Steckbrief-Leiste.
      return null;
    case "downloads":
      return <DownloadsSection block={block} pageTone={pageTone} />;
    case "inventory":
      return <InventoryBlock block={block} variant="section" pageTone={pageTone} />;
    case "mediaBlock": {
      const media = block.media;
      const id = media && typeof media === "object" ? media.id : media;
      if (heroMediaId != null && id != null && String(id) === String(heroMediaId)) return null;
      return <CmsSection pageTone={pageTone}>{fallback}</CmsSection>;
    }
    default:
      return <CmsSection pageTone={pageTone}>{fallback}</CmsSection>;
  }
}
