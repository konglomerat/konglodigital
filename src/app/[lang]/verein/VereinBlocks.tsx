// Die CMS-Blöcke der Vereinsseite als Sektionen des Entwurfs „Verein“
// (Claude Design). Jede Sektion läuft über die ganze Fensterbreite, der
// Inhalt hält sich an 1200px.
//
// Die Redaktion baut die Seite mit den vorhandenen Blöcken. Benachbarte
// Blöcke werden zu einer Sektion:
// - Inhalt + Karten-Raster      → Text links, rechts ein weißes Blatt mit den
//                                 Karten als Liste mit Gesichtern (hellgelbes
//                                 Terrazzo, darunter die Werkbereich-Marken)
// - Call to Action + Live-Inhalt „Nächste Termine“
//                               → Aufruf links, Wochenkalender rechts (blaues Terrazzo)
// - Akkordeon + Download-Liste  → Fragen links, Dokumente rechts
// - Medienblock direkt nach einem Inhalt, Call to Action oder Kalender
//                               → das Foto angepinnt daneben (wie im Kopf)
// Für sich allein:
// - Karten-Raster               → nummerierte Karten mit Händen auf Rosa
// - Kontakt                     → weißes Blatt auf pinkem Terrazzo
// - Inhalt / Call to Action / Medien / alles andere → schlichte Sektion
//
// Im Text ist h2 der Sektionstitel, der Absatz direkt danach der Lead.
import { Suspense, type ReactNode } from "react";

import { faMap } from "@fortawesome/free-solid-svg-icons";

import Button from "@/components/knglmrt/Button";
import Divider from "@/components/knglmrt/Divider";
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
import { findWerkbereich } from "@/lib/werkbereiche";

import { EditableBlocks } from "../components/page-editor/PageEditor";
import WerkbereichMark from "../components/WerkbereichMark";
import CmsButton from "../werkbereiche/CmsButton";
import { CmsMedia, PayloadBlockView } from "../werkbereiche/PayloadBlocks";
import PayloadRichText from "../werkbereiche/PayloadRichText";
import { ArrowLink } from "../werkbereiche/SectionBlocks";
import VereinWeek, { VereinWeekSkeleton } from "./VereinWeek";
import { VereinFace, VereinHand } from "./doodles";
import PinnedPhoto from "./PinnedPhoto";
import styles from "./VereinPage.module.css";

type SectionKind = "orte" | "wege" | "kalender" | "wissen" | "kontakt" | "text" | "aufruf" | "medium" | "sonst";
/** `photo`: ein folgender Medienblock, angepinnt neben dem Text. */
type Section = { kind: SectionKind; blocks: PayloadBlock[]; photo?: PayloadBlock };

/** Sektionen, neben die ein folgender Medienblock als angepinntes Foto rückt. */
const TAKES_PHOTO = new Set<SectionKind>(["text", "kalender", "aufruf"]);

const isCalendar = (block?: PayloadBlock) =>
  block?.blockType === "appSlot" && block.slot === "calendarUpcoming";

const pair = (a: PayloadBlock, b: PayloadBlock | undefined, first: string, second: string) =>
  b && ((a.blockType === first && b.blockType === second) || (a.blockType === second && b.blockType === first))
    ? a.blockType === first ? [a, b] : [b, a]
    : null;

export function groupVereinSections(blocks: PayloadBlock[]): Section[] {
  const sections: Section[] = [];
  for (let index = 0; index < blocks.length; index++) {
    const block = blocks[index];
    const next = blocks[index + 1];
    const take = (kind: SectionKind, members: PayloadBlock[]) => {
      index += members.length - 1;
      const following = blocks[index + 1];
      const photo = TAKES_PHOTO.has(kind) && following?.blockType === "mediaBlock" ? following : undefined;
      if (photo) index += 1;
      sections.push({ kind, blocks: members, photo });
    };

    if (block.blockType === "content" && next?.blockType === "cardGrid") take("orte", [block, next]);
    else if (block.blockType === "cta" && isCalendar(next)) take("kalender", [block, next!]);
    else if (isCalendar(block) && next?.blockType === "cta") take("kalender", [next, block]);
    else if (pair(block, next, "accordion", "downloads")) take("wissen", pair(block, next, "accordion", "downloads")!);
    else if (isCalendar(block)) take("kalender", [block]);
    else if (block.blockType === "cardGrid") take("wege", [block]);
    else if (block.blockType === "accordion" || block.blockType === "downloads") take("wissen", [block]);
    else if (block.blockType === "contact") take("kontakt", [block]);
    else if (block.blockType === "content") take("text", [block]);
    else if (block.blockType === "cta") take("aufruf", [block]);
    else if (block.blockType === "mediaBlock") take("medium", [block]);
    else take("sonst", [block]);
  }
  return sections;
}

// —— Bausteine ————————————————————————————————————————————————

/** Eine Sektion über die ganze Fensterbreite; der Inhalt zurück auf 1200px. */
function Band({ ground = "", children }: { ground?: string; children: ReactNode }) {
  return (
    <section className={`knglmrt-full-bleed overflow-x-clip ${ground}`}>
      <div className="mx-auto w-full max-w-[1200px] px-4 py-14 md:px-8 md:py-20">{children}</div>
    </section>
  );
}

const getMedia = (value: unknown): PayloadMedia | null =>
  value && typeof value === "object" ? (value as PayloadMedia) : null;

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

const withNodes = (data: PayloadRichTextData, children: PayloadRichTextNode[]): PayloadRichTextData => ({
  ...data,
  root: { ...data.root, children },
});

/** Alle Spalten eines Inhalt-Blocks als ein Text. */
const contentText = (block: PayloadBlock): PayloadRichTextData | null => {
  const columns = block.columns ?? [];
  const first = columns.find((column) => column.richText)?.richText;
  if (!first) return null;
  return withNodes(first, columns.flatMap((column) => column.richText?.root?.children ?? []));
};

const contentLinks = (block: PayloadBlock) =>
  (block.columns ?? []).flatMap((column) => (column.enableLink && column.link ? [{ link: column.link }] : []));

/**
 * Sektionstext mit Titel (h2) und Lead. `divider` setzt die gezeichnete
 * Linie zwischen Titel und Text.
 */
function SectionText({
  data,
  lead = true,
  divider = false,
  small = false,
}: {
  data?: PayloadRichTextData | null;
  lead?: boolean;
  divider?: boolean;
  small?: boolean;
}) {
  if (!data?.root) return null;
  const className = `${styles.text} ${lead ? styles.lead : ""} ${small ? styles.small : ""}`;
  const nodes = data.root.children ?? [];
  if (!divider || nodes[0]?.type !== "heading") return <PayloadRichText data={data} className={className} />;
  return (
    <div className={className}>
      <PayloadRichText data={withNodes(data, nodes.slice(0, 1))} />
      <Divider number={5} width={180} height={8} color="var(--primary)" className="mb-5" repeat />
      <PayloadRichText data={withNodes(data, nodes.slice(1))} />
    </div>
  );
}

function Buttons({
  links,
  kinds = ["primary", "secondary"],
}: {
  links?: Array<{ link?: PayloadLink | null }> | null;
  kinds?: Array<"primary" | "secondary" | "emphasis">;
}) {
  if (!links?.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-3">
      {links.map((entry, index) => (
        <CmsButton
          key={`${entry.link?.label ?? "link"}-${index}`}
          link={entry.link}
          kind={kinds[Math.min(index, kinds.length - 1)]}
        />
      ))}
    </div>
  );
}

/** Dekoration: Doodles sind für Screenreader unsichtbar. */
function Doodle({ className = "", children }: { className?: string; children: ReactNode }) {
  return (
    <span aria-hidden="true" className={`pointer-events-none ${className}`}>
      {children}
    </span>
  );
}

type Card = PayloadRecord & {
  title?: string | null;
  description?: PayloadRichTextData | null;
  enableLink?: boolean | null;
  link?: PayloadLink | null;
};

const cardHref = (card: Card) => (card.enableLink ? resolvePayloadLinkHref(card.link) : null);

// —— Sektionen ————————————————————————————————————————————————

/** Eine Handvoll Werkbereich-Marken unter dem Einstiegstext. */
const MARKEN = ["holz", "textil", "elektronik", "3d-druck", "cnc", "darkroom"];
/** Gesichter für die Liste der Orte, der Reihe nach. */
const ORTE_FACES = [7, 8, 18, 22];

function OrteSection({ text, list }: { text: PayloadBlock; list?: PayloadBlock }) {
  const cards = (list?.cards ?? []) as Card[];
  return (
    <Band ground="knglmrt-terrazzo-hellgelb werk-ground-soft">
      <div className={`grid items-start gap-12 ${list ? "lg:grid-cols-2" : ""}`}>
        <div className="flex min-w-0 flex-col">
          <SectionText data={contentText(text)} />
          <Buttons links={contentLinks(text)} />
          <div className="mt-8 flex flex-wrap items-end gap-x-6 gap-y-4">
            {MARKEN.map((slug) => {
              const werkbereich = findWerkbereich(slug);
              if (!werkbereich) return null;
              return (
                <a
                  key={slug}
                  href={`/werkbereiche/${slug}`}
                  title={werkbereich.name}
                  aria-label={werkbereich.name}
                  className="transition-opacity hover:opacity-60"
                >
                  <WerkbereichMark werkbereich={werkbereich} height={44} />
                </a>
              );
            })}
          </div>
        </div>
        {list ? (
          <div className="knglmrt-panel flex min-w-0 flex-col p-6 md:p-8">
            <SectionText data={list.introContent} lead={false} small />
            <ul className="mt-4">
              {cards.map((card, index) => {
                const href = cardHref(card);
                return (
                  <li
                    key={String(card.id ?? index)}
                    className="grid grid-cols-[72px_minmax(0,1fr)] items-center gap-4 border-t border-foreground py-4"
                  >
                    <Doodle className="flex justify-center">
                      <VereinFace number={ORTE_FACES[index % ORTE_FACES.length]} size={76} title="" />
                    </Doodle>
                    <div className="min-w-0">
                      {href ? (
                        <a
                          href={href}
                          target={card.link?.newTab ? "_blank" : undefined}
                          rel={card.link?.newTab ? "noreferrer" : undefined}
                          className="font-bold text-primary no-underline hover:text-[var(--ui-action-hover)]"
                        >
                          {card.title}
                        </a>
                      ) : (
                        <span className="font-bold">{card.title}</span>
                      )}
                      <PayloadRichText data={card.description} className="text-pretty" />
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </Band>
  );
}

/** Hände für die nummerierten Karten, der Reihe nach. */
const WEGE_HANDS = [3, 9, 11, 5];
const WEGE_COLUMNS = { "2": "md:grid-cols-2", "3": "md:grid-cols-3", "4": "md:grid-cols-2 lg:grid-cols-4" } as const;

function WegeSection({ block }: { block: PayloadBlock }) {
  const cards = (block.cards ?? []) as Card[];
  return (
    <Band ground="bg-primary-soft">
      {block.introContent ? (
        <div className="mb-9">
          <PayloadRichText data={block.introContent} className={`${styles.text} ${styles.inline}`} />
        </div>
      ) : null}
      <div className={`grid gap-6 ${WEGE_COLUMNS[block.columnCount ?? "3"]}`}>
        {cards.map((card, index) => {
          const href = cardHref(card);
          const label = card.link?.label && card.link.label !== card.title ? card.link.label : "Mehr erfahren";
          return (
            <article key={String(card.id ?? index)} className="flex min-w-0 flex-col gap-3 bg-card p-7">
              <div className="flex items-start justify-between gap-4">
                <span className="knglmrt-num pt-1 text-primary">{String(index + 1).padStart(2, "0")}</span>
                <Doodle>
                  <VereinHand number={WEGE_HANDS[index % WEGE_HANDS.length]} size={104} title="" />
                </Doodle>
              </div>
              <h3 className="font-[family-name:var(--font-display)] text-[length:var(--ui-size-section)] font-black leading-[var(--ui-line-section)] text-balance">
                {card.title}
              </h3>
              <PayloadRichText data={card.description} className="flex-1 text-pretty" />
              {href ? (
                <ArrowLink href={href} newTab={card.link?.newTab} className="pt-1">
                  {label}
                </ArrowLink>
              ) : null}
            </article>
          );
        })}
      </div>
    </Band>
  );
}

const isVideo = (block?: PayloadBlock) => getMedia(block?.media)?.mimeType?.startsWith("video/") ?? false;

/** Ein Medienblock als angepinntes Foto; Videos bleiben im Player. */
function Photo({
  block,
  tilt,
  className = "",
  children,
}: {
  block: PayloadBlock;
  tilt?: "left" | "right";
  className?: string;
  children?: ReactNode;
}) {
  if (isVideo(block)) return <div className={className}><CmsMedia media={block.media} /></div>;
  return (
    <PinnedPhoto media={block.media} tilt={tilt} className={className}>
      {children}
    </PinnedPhoto>
  );
}

/** Text allein — oder mit angepinntem Foto links daneben. */
function TextSection({ text, photo }: { text: PayloadBlock; photo?: PayloadBlock }) {
  const body = (
    <div className="min-w-0">
      <SectionText data={contentText(text)} divider />
      <Buttons links={contentLinks(text)} />
    </div>
  );
  return (
    <Band>
      {photo ? (
        <div className="grid items-center gap-x-14 gap-y-6 lg:grid-cols-2">
          <Photo block={photo} tilt="left" className="mx-auto max-w-[520px]">
            <Doodle className="absolute -bottom-6 -right-2 z-10 -rotate-6">
              <VereinFace number={9} size={110} title="" />
            </Doodle>
          </Photo>
          {body}
        </div>
      ) : (
        <div className="max-w-[760px]">{body}</div>
      )}
    </Band>
  );
}

function KalenderSection({ cta, photo }: { cta?: PayloadBlock; photo?: PayloadBlock }) {
  const calendar = (
    <Suspense fallback={<VereinWeekSkeleton />}>
      <VereinWeek />
    </Suspense>
  );
  return (
    <Band ground="knglmrt-terrazzo-grob-blau werk-ground-soft">
      {cta ? (
        <div className="grid items-start gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          <div className="flex min-w-0 flex-col pt-2">
            <SectionText data={cta.richText} />
            <Buttons links={cta.links} />
            {photo ? (
              <Photo block={photo} className="mt-6 max-w-[520px] self-center lg:self-start">
                <Doodle className="absolute -right-4 -top-4 z-10 rotate-6">
                  <VereinHand number={4} size={130} title="" />
                </Doodle>
              </Photo>
            ) : (
              <Doodle className="mt-8 hidden -rotate-3 self-start lg:block">
                <VereinHand number={4} size={150} title="" />
              </Doodle>
            )}
          </div>
          {calendar}
        </div>
      ) : (
        <div className="mx-auto max-w-[640px]">{calendar}</div>
      )}
    </Band>
  );
}

type AccordionItem = PayloadRecord & { title?: string | null; content?: PayloadRichTextData | null };

function Fragen({ block }: { block: PayloadBlock }) {
  const items = (block.items ?? []) as AccordionItem[];
  return (
    <div className="flex min-w-0 flex-col">
      {block.heading ? <h2 className={styles.heading}>{block.heading}</h2> : null}
      <SectionText data={block.introContent} lead={false} />
      <div className="mt-2 border border-foreground">
        {items.map((item, index) => (
          <details key={String(item.id ?? index)} open={index === 0} className="group border-t border-foreground first:border-t-0">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 font-bold transition-colors hover:bg-primary-soft [&::-webkit-details-marker]:hidden">
              <span className="min-w-0">{item.title}</span>
              <span aria-hidden="true" className="flex-none font-[family-name:var(--font-num)] text-[length:var(--ui-size-card)] leading-none text-primary">
                <span className="group-open:hidden">+</span>
                <span className="hidden group-open:inline">−</span>
              </span>
            </summary>
            <PayloadRichText data={item.content} className="max-w-[62ch] text-pretty px-5 pb-5" />
          </details>
        ))}
      </div>
    </div>
  );
}

type DownloadItem = PayloadRecord & {
  label?: string | null;
  description?: string | null;
  file?: unknown;
  url?: string | null;
  newTab?: boolean | null;
};

function Dokumente({ block }: { block: PayloadBlock }) {
  const items = ((block.items ?? []) as DownloadItem[]).flatMap((item) => {
    const file = getMedia(item.file);
    const href = resolvePayloadMediaUrl(file?.url) ?? safeHref(item.url);
    if (!href || !item.label) return [];
    const pdf = /\.pdf(?:$|[?#])/i.test(href) || file?.mimeType === "application/pdf";
    return [{ ...item, href, file, pdf }];
  });
  return (
    <div className="flex min-w-0 flex-col">
      <SectionText data={block.introContent} lead={false} />
      <div className="mt-4 flex flex-col border-t border-foreground">
        {items.map((item, index) => (
          <a
            key={`${item.href}-${index}`}
            href={item.href}
            target={item.newTab ? "_blank" : undefined}
            rel={item.newTab ? "noreferrer" : undefined}
            download={item.file?.filename ?? undefined}
            className="group flex items-center justify-between gap-4 border-b border-foreground py-4 text-foreground no-underline"
          >
            <span className="flex min-w-0 flex-col">
              <span className="font-bold group-hover:text-primary">{item.label}</span>
              {item.description ? <span className="text-muted-foreground">{item.description}</span> : null}
            </span>
            <span className="knglmrt-label flex-none text-muted-foreground group-hover:text-primary">
              {item.pdf ? "PDF ↓" : "Öffnen →"}
            </span>
          </a>
        ))}
      </div>
    </div>
  );
}

function WissenSection({ blocks }: { blocks: PayloadBlock[] }) {
  return (
    <Band>
      <div className={`grid items-start gap-14 ${blocks.length > 1 ? "lg:grid-cols-2" : "max-w-[720px]"}`}>
        {blocks.map((block, index) =>
          block.blockType === "accordion" ? (
            <Fragen key={String(block.id ?? index)} block={block} />
          ) : (
            <Dokumente key={String(block.id ?? index)} block={block} />
          ),
        )}
      </div>
    </Band>
  );
}

function KontaktSection({ block }: { block: PayloadBlock }) {
  // Nach einer Leerzeile im Adressfeld folgt der Gruß.
  const [address = "", ...greeting] = (block.address ?? "").trim().split(/\n\s*\n/);
  const email = block.email?.trim();
  const phone = block.phone?.trim();
  const map = safeHref(block.mapUrl);
  return (
    <Band ground="knglmrt-terrazzo-kraeftig-pink">
      <div className="knglmrt-panel relative mx-auto mt-10 grid max-w-[960px] items-center gap-10 px-6 pb-10 pt-12 md:grid-cols-2 md:p-10">
        <div className="flex min-w-0 flex-col">
          {block.heading ? <h2 className={styles.heading}>{block.heading}</h2> : null}
          <SectionText data={block.introContent} lead={false} />
          <Buttons links={block.links} kinds={["secondary"]} />
        </div>
        <address className="flex min-w-0 flex-col not-italic">
          {address.split("\n").map((line, index) => (
            <span key={index}>{line}</span>
          ))}
          <Button href="/rosenwerk/karte" kind="secondary" icon={faMap} className="mb-1 mt-4 self-start">
            3D Karte
          </Button>
          {email ? (
            <a href={`mailto:${email}`} className="mt-3 font-[family-name:var(--font-num)] text-primary [overflow-wrap:anywhere]">
              {email}
            </a>
          ) : null}
          {phone ? (
            <a href={`tel:${phone.replace(/[^+\d]/g, "")}`} className="font-[family-name:var(--font-num)] text-primary">
              {phone}
            </a>
          ) : null}
          {map ? (
            <ArrowLink href={map} newTab={!map.startsWith("/")} className="mt-3">
              Lageplan
            </ArrowLink>
          ) : null}
          {greeting.length ? (
            <span className="mt-6 whitespace-pre-line text-muted-foreground">{greeting.join("\n\n")}</span>
          ) : null}
        </address>
        <Doodle className="absolute -top-[72px] right-6 flex items-end gap-1 md:right-9">
          <VereinFace number={2} size={84} title="" />
          <VereinFace number={14} size={100} title="" />
          <VereinFace number={20} size={80} flip title="" />
        </Doodle>
      </div>
    </Band>
  );
}

function AufrufSection({ block, photo }: { block: PayloadBlock; photo?: PayloadBlock }) {
  return (
    <Band>
      <div className="knglmrt-panel flex flex-wrap-reverse items-center gap-x-10 gap-y-6 px-6 py-8 md:px-10 md:py-9">
        <div className="flex min-w-0 flex-[1_1_380px] flex-col">
          <SectionText data={block.richText} />
          <Buttons links={block.links} kinds={["emphasis", "secondary"]} />
        </div>
        {photo ? (
          <Photo block={photo} className="max-w-[420px] flex-[1_1_300px]" />
        ) : (
          <Doodle className="flex flex-none items-end">
            <VereinFace number={3} size={140} title="" />
            <VereinFace number={21} size={110} flip title="" className="-ml-6" />
          </Doodle>
        )}
      </div>
    </Band>
  );
}

function VereinSection({ section }: { section: Section }) {
  const [first, second] = section.blocks;
  switch (section.kind) {
    case "orte":
      return <OrteSection text={first} list={second} />;
    case "wege":
      return <WegeSection block={first} />;
    case "kalender":
      return <KalenderSection cta={first.blockType === "cta" ? first : undefined} photo={section.photo} />;
    case "wissen":
      return <WissenSection blocks={section.blocks} />;
    case "kontakt":
      return <KontaktSection block={first} />;
    case "text":
      return <TextSection text={first} photo={section.photo} />;
    case "aufruf":
      return <AufrufSection block={first} photo={section.photo} />;
    case "medium":
      return (
        <Band>
          <Photo block={first} className="mx-auto max-w-[560px]" />
        </Band>
      );
    default:
      return (
        <Band>
          <PayloadBlockView block={first} />
        </Band>
      );
  }
}

export default function VereinBlocks({
  blocks,
  heroMediaId,
}: {
  blocks?: PayloadBlock[] | null;
  /** Das Foto im Kopf — derselbe Medienblock erscheint nicht ein zweites Mal. */
  heroMediaId?: string | number | null;
}) {
  if (!blocks?.length) return null;
  const isHeroMedia = (block: PayloadBlock) => {
    if (block.blockType !== "mediaBlock" || heroMediaId == null) return false;
    const id = getMedia(block.media)?.id ?? block.media;
    return id != null && String(id) === String(heroMediaId);
  };
  const visible = blocks.filter((block) => !isHeroMedia(block));
  const view = groupVereinSections(visible).map((section, index) => (
    <VereinSection key={String(section.blocks[0]?.id ?? index)} section={section} />
  ));
  // Im Editor steht jeder Block für sich, damit er bearbeitbar bleibt.
  return (
    <EditableBlocks
      area="layout"
      view={view}
      items={blocks.map((block, index) => ({
        id: String(block.id ?? index),
        node: isHeroMedia(block) ? (
          <Band>
            <p className="text-muted-foreground">Foto im Kopf der Seite</p>
          </Band>
        ) : (
          <VereinSection section={groupVereinSections([block])[0]} />
        ),
      }))}
    />
  );
}
