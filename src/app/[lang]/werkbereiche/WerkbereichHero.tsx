// Kopf C aus dem Entwurf „Werkbereichsseiten“: Terrazzo-Grund des Bereichs
// mit Zurück-Taste und weißem Titelblatt, dahinter schwebt das Einstiegsfoto,
// darunter die Steckbrief-Leiste in der Tint-Farbe. Alle Inhalte kommen aus
// dem CMS: Titel, Hero (Text, zwei Links, Foto) und die Sidebar-Blöcke.
import type { ReactNode } from "react";

import {
  resolvePayloadMediaUrl,
  type PayloadLink,
  type PayloadMedia,
  type PayloadRichText as PayloadRichTextData,
} from "@/lib/payload-cms";
import { WERKBEREICH_GROUND, type WerkbereichTone } from "@/lib/werkbereiche";

import BackLink from "../components/BackLink";
import CmsButton from "./CmsButton";
import PayloadRichText from "./PayloadRichText";

/** Unterzeile unter dem Titel: Kartentitel-Größe statt Lead, kurz gehalten. */
const subline =
  "max-w-[52ch] font-[family-name:var(--font-narrow)] text-[length:var(--ui-size-card)] font-semibold leading-[var(--ui-line-card)]";

const hasText = (data?: PayloadRichTextData | null) =>
  JSON.stringify(data?.root ?? {}).includes('"text":"');

export default function WerkbereichHero({
  title,
  lead,
  leadRichText,
  links,
  media,
  tone,
  back,
  facts,
}: {
  title: string;
  lead?: string | null;
  leadRichText?: PayloadRichTextData | null;
  links?: Array<{ link?: PayloadLink | null }> | null;
  media?: PayloadMedia | string | number | null;
  tone: WerkbereichTone;
  back: { href: string; label: string };
  facts?: ReactNode;
}) {
  const photo = media && typeof media === "object" ? media : null;
  const src = resolvePayloadMediaUrl(photo?.url);

  return (
    <section className="border-b border-foreground">
      {/* Foto und Titelblatt teilen sich ab lg eine Grid-Zelle: das Foto hat
          eine feste Größe, sitzt rechts und mittig (gleicher Abstand oben wie
          unten) und schwebt hinter dem Blatt. Die Zurück-Taste hängt direkt
          über dem Blatt. Darunter stapeln sich Blatt und Foto, das Blatt
          überlappt den oberen Fotorand. */}
      <div className={`px-4 py-6 md:px-12 lg:py-8 ${WERKBEREICH_GROUND[tone]}`}>
        <div className="grid lg:max-w-[1140px]">
          <div
            className={`relative z-10 flex min-w-0 flex-col gap-3 lg:[grid-area:1/1] lg:self-center ${
              src ? "mr-10 lg:mr-0 lg:w-[min(720px,calc(100%-160px))]" : "lg:max-w-[720px]"
            }`}
          >
            <BackLink href={back.href} label={back.label} preferHistory />
            <div className="flex flex-col gap-3 border border-foreground bg-card px-6 py-6 md:px-8 md:py-7">
              <h1
                lang="de"
                className="hyphens-auto break-words text-[length:clamp(var(--ui-size-title),4.6vw,68px)] leading-none"
              >
                {title}
              </h1>
              {hasText(leadRichText) ? (
                <PayloadRichText data={leadRichText} className={subline} />
              ) : lead ? (
                <p className={subline}>{lead}</p>
              ) : null}
              {links?.length ? (
                <div className="mt-1.5 flex flex-wrap gap-2.5">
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
          </div>
          {src ? (
            // Payload-Medien können je nach Storage-Adapter ohne Maße ankommen.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt={photo?.alt ?? ""}
              className="-mt-10 h-[210px] w-[280px] max-w-full justify-self-end object-cover lg:[grid-area:1/1] lg:mt-0 lg:h-[300px] lg:w-[400px] lg:self-center"
            />
          ) : null}
        </div>
      </div>
      {facts ? (
        <div className="werk-tint border-t border-foreground px-4 md:px-12">
          <div className="werk-facts">{facts}</div>
        </div>
      ) : null}
    </section>
  );
}
