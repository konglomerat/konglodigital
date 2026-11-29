import type { Metadata } from "next";

import {
  loadPayloadWerkbereichPage,
  resolvePayloadMediaUrl,
} from "@/lib/payload-cms";

import { werkbereichDefaultBlocks } from "@/lib/werkbereich-content";
import { getServerSession } from "@/lib/server-session";

import { findVereinsprojekt, findWerkbereichTone } from "@/lib/werkbereiche";
import type { PayloadBlock } from "@/lib/payload-cms";

import PayloadBlocks from "./PayloadBlocks";
import WerkbereichHero from "./WerkbereichHero";
import WerkbereichSideNav from "./WerkbereichSideNav";
import PageEditor from "../components/page-editor/PageEditor";

export const getWerkbereichCmsMetadata = async ({
  slug,
  fallbackTitle,
  fallbackDescription,
}: {
  slug: string;
  fallbackTitle: string;
  fallbackDescription?: string;
}): Promise<Metadata> => {
  const page = await loadPayloadWerkbereichPage(slug);
  const metaImage =
    page?.meta?.image && typeof page.meta.image === "object"
      ? resolvePayloadMediaUrl(page.meta.image.url)
      : null;

  return {
    title: page?.meta?.title || page?.title || fallbackTitle,
    description: page?.meta?.description || fallbackDescription,
    openGraph: metaImage ? { images: [{ url: metaImage }] } : undefined,
  };
};

export default async function WerkbereichCmsPage({
  slug,
  fallbackTitle,
  fallbackDescription,
}: {
  slug: string;
  fallbackTitle: string;
  fallbackDescription?: string;
}) {
  const page = await loadPayloadWerkbereichPage(slug);
  const printing = slug === "3d-druck";
  const user = printing ? (await getServerSession()).user : null;
  const blocks = page ? page.layout : werkbereichDefaultBlocks(slug);
  const tone = findWerkbereichTone(slug);
  const isProjekt = Boolean(findVereinsprojekt(slug));
  const heroMedia = page?.hero?.media;
  const heroMediaId =
    heroMedia && typeof heroMedia === "object" ? heroMedia.id : heroMedia;
  const sidebarBlocks: PayloadBlock[] = page?.sidebarLayout?.length
    ? page.sidebarLayout
    : [{ blockType: "appSlot", blockName: "Nächste Termine", slot: "calendarUpcoming" }];

  return (
    <PageEditor key={page?.id ?? slug} pageId={page?.id}>
      {/* Die Seite läuft bis an Kopf, Fuß und rechten Fensterrand (auch über
          den max-w-Rahmen von <main> hinaus); links bleibt die Bereichsnavigation. */}
      <div
        className={`werk-tone-${tone} werk-page -mx-3 -my-4 grid grid-cols-1 items-start md:-my-10 md:ml-0 md:grid-cols-[212px_minmax(0,1fr)]`}
      >
        <WerkbereichSideNav className="pt-8" />
        <article className="min-w-0 md:min-h-full md:border-l md:border-foreground">
          <WerkbereichHero
            title={page?.title || fallbackTitle}
            lead={page?.meta?.description || fallbackDescription}
            leadRichText={page?.hero?.richText}
            links={page?.hero?.links}
            media={heroMedia}
            tone={tone}
            back={
              isProjekt
                ? { href: "/werkbereiche#projekte-heading", label: "Projekte" }
                : { href: "/werkbereiche", label: "Werkbereiche" }
            }
            facts={
              <PayloadBlocks
                blocks={sidebarBlocks}
                werkbereich={slug}
                area="sidebarLayout"
                variant="facts"
              />
            }
          />
          {printing && user ? (
            <PayloadBlocks
              blocks={blocks}
              blockGroup="self-service"
              variant="sections"
              pageTone={tone}
            />
          ) : null}
          <PayloadBlocks
            blocks={blocks}
            werkbereich={slug}
            blockGroup={printing ? "content" : undefined}
            variant="sections"
            pageTone={tone}
            heroMediaId={heroMediaId}
          />
        </article>
      </div>
    </PageEditor>
  );
}
