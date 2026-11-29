// Kopf der Vereinsseite nach dem Entwurf „Verein“: links Dachzeile, Titel,
// gezeichnete Linie, Unterzeile, Text und zwei Tasten; rechts das Foto als
// leicht gedrehtes Blatt, umringt von Gesichtern und einer Hand.
//
// Aus dem CMS: Titel (page.title), Unterzeile (meta.description), Hero-Text
// (erste Überschrift = Dachzeile, Absätze = Text), Hero-Links und Hero-Foto.
import Divider from "@/components/knglmrt/Divider";
import {
  type PayloadLink,
  type PayloadMedia,
  type PayloadRichText as PayloadRichTextData,
  type PayloadRichTextNode,
} from "@/lib/payload-cms";

import { VereinFace, VereinHand } from "./doodles";
import PinnedPhoto from "./PinnedPhoto";
import CmsButton from "../werkbereiche/CmsButton";
import PayloadRichText from "../werkbereiche/PayloadRichText";

const plainText = (node: PayloadRichTextNode): string =>
  node.type === "linebreak" ? " " : (node.text ?? "") + (node.children ?? []).map(plainText).join("");

export default function VereinHero({
  title,
  subtitle,
  richText,
  links,
  media,
}: {
  title: string;
  subtitle?: string | null;
  richText?: PayloadRichTextData | null;
  links?: Array<{ link?: PayloadLink | null }> | null;
  media?: PayloadMedia | string | number | null;
}) {
  const nodes = richText?.root?.children ?? [];
  const eyebrowNode = nodes.find((node) => node.type === "heading");
  const eyebrow = eyebrowNode ? plainText(eyebrowNode).trim() : "";
  const body = nodes.filter((node) => node !== eyebrowNode);

  return (
    <section className="knglmrt-full-bleed overflow-hidden">
      <div className="mx-auto grid w-full max-w-[1200px] items-center gap-x-14 gap-y-12 px-4 pb-16 pt-10 md:px-8 md:pb-20 md:pt-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-5">
          {eyebrow ? <p className="knglmrt-caption text-muted-foreground">{eyebrow}</p> : null}
          <h1 lang="de" className="hyphens-auto break-words text-[length:clamp(var(--ui-size-title),6vw,66px)] leading-none">
            {title}
          </h1>
          <Divider number={2} width={220} height={8} color="var(--primary)" />
          {subtitle ? (
            <p className="max-w-[32ch] text-pretty font-[family-name:var(--font-narrow)] text-[length:var(--ui-size-card)] font-semibold leading-[var(--ui-line-card)] text-primary">
              {subtitle}
            </p>
          ) : null}
          {richText && body.length ? (
            <PayloadRichText
              data={{ ...richText, root: { ...richText.root, children: body } }}
              className="max-w-[52ch] text-pretty"
            />
          ) : null}
          {links?.length ? (
            <div className="mt-2 flex flex-wrap gap-3">
              {links.map((entry, index) => (
                <CmsButton
                  key={`${entry.link?.label ?? "link"}-${index}`}
                  link={entry.link}
                  kind={index === 0 ? "emphasis" : "secondary"}
                />
              ))}
            </div>
          ) : null}
        </div>

        {/* Das Foto als Blatt, die Doodles sitzen auf seinen Ecken. */}
        <PinnedPhoto media={media} priority className="mx-auto max-w-[460px]">
          <span aria-hidden="true" className="absolute -left-4 -top-6 z-10 -rotate-[8deg]">
            <VereinFace number={4} size={120} title="" />
          </span>
          <span aria-hidden="true" className="absolute -top-8 right-0 z-10 rotate-6">
            <VereinFace number={17} size={100} flip title="" />
          </span>
          <span aria-hidden="true" className="absolute -bottom-4 -left-6 z-10 -rotate-[4deg]">
            <VereinHand number={5} size={120} title="" />
          </span>
          <span aria-hidden="true" className="absolute -bottom-4 -right-5 z-10 rotate-[10deg]">
            <VereinFace number={23} size={110} title="" />
          </span>
        </PinnedPhoto>
      </div>
    </section>
  );
}
