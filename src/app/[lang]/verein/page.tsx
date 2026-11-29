// src/app/[lang]/verein/page.tsx — die Vereinsseite nach dem Entwurf
// „Verein“ (Claude Design): Kopf mit Foto → Idee + Orte → Dein Platz →
// Teilen → Hilf mit + Kalender → Gut zu wissen + Dokumente → Kontakt.
// Inhalt kommt aus dem CMS (Seite „verein“); wie die Blöcke zu Sektionen
// werden, steht in VereinBlocks.tsx. Ohne CMS tragen dieselben Blöcke aus
// src/lib/verein-content.ts die Seite.
import type { Metadata } from "next";

import PageEditor from "../components/page-editor/PageEditor";
import { loadPayloadPage } from "@/lib/payload-cms";
import { VEREIN_HERO, VEREIN_SUBTITLE, VEREIN_TITLE, vereinDefaultBlocks } from "@/lib/verein-content";
import { payloadPageMetadata } from "../components/PayloadPageContent";
import VereinBlocks from "./VereinBlocks";
import VereinHero from "./VereinHero";

const loadVereinPage = () => loadPayloadPage("verein", "ueber-uns");

const hasText = (value: unknown) => JSON.stringify(value ?? {}).includes('"text":"');

export async function generateMetadata(): Promise<Metadata> {
  return payloadPageMetadata(await loadVereinPage(), {
    title: VEREIN_TITLE,
    description: VEREIN_SUBTITLE,
  });
}

export default async function VereinPage() {
  const page = await loadVereinPage();
  // Hero-Text und -Tasten aus dem CMS; solange dort nichts steht, die des Entwurfs.
  const hero = page?.hero;
  // Ohne eigenes Hero-Foto nimmt der Kopf das Foto aus dem ersten Medienblock.
  const firstBlock = page?.layout?.[0];
  const heroMedia = hero?.media ?? (firstBlock?.blockType === "mediaBlock" ? firstBlock.media : null);
  const heroMediaId = heroMedia && typeof heroMedia === "object" ? heroMedia.id : heroMedia;

  return (
    <PageEditor key={page?.id ?? "verein"} pageId={page?.id}>
      {/* Die Sektionen reichen bis an Kopf und Fuß der Seite. */}
      <article className="-my-4 md:-my-10">
        <VereinHero
          title={page?.title || VEREIN_TITLE}
          subtitle={page ? page.meta?.description : VEREIN_SUBTITLE}
          richText={hasText(hero?.richText) ? hero?.richText : VEREIN_HERO.richText}
          links={hero?.links?.length ? hero.links : VEREIN_HERO.links}
          media={heroMedia}
        />
        <VereinBlocks blocks={page ? page.layout : vereinDefaultBlocks()} heroMediaId={heroMediaId} />
      </article>
    </PageEditor>
  );
}
