// Ein Foto als angepinntes Blatt: weißes Panel mit zartrosa Kante, leicht
// gedreht, darunter die Bildunterschrift (Caption des Mediums). Doodles
// kommen als `children` und sitzen absolut auf den Ecken.
import type { ReactNode } from "react";

import {
  resolvePayloadMediaUrl,
  type PayloadMedia,
  type PayloadRichText as PayloadRichTextData,
} from "@/lib/payload-cms";

import PayloadRichText from "../werkbereiche/PayloadRichText";

const hasText = (data?: PayloadRichTextData | null) =>
  JSON.stringify(data?.root ?? {}).includes('"text":"');

export default function PinnedPhoto({
  media,
  tilt = "right",
  priority = false,
  className = "",
  children,
}: {
  media?: PayloadMedia | string | number | null;
  tilt?: "left" | "right";
  /** Das Foto im Kopf lädt sofort, alle anderen erst beim Scrollen. */
  priority?: boolean;
  className?: string;
  children?: ReactNode;
}) {
  const photo: PayloadMedia | null = media && typeof media === "object" ? media : null;
  const src = resolvePayloadMediaUrl(photo?.url);
  return (
    <div className={`relative w-full px-6 py-9 md:px-8 ${className}`}>
      <figure className={`knglmrt-panel relative p-3 ${tilt === "right" ? "rotate-[1.5deg]" : "-rotate-[1.5deg]"}`}>
        <div className="knglmrt-terrazzo-grob-rosa aspect-[4/3] w-full overflow-hidden">
          {src ? (
            // Payload-Medien können je nach Storage-Adapter ohne Maße ankommen.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt={photo?.alt ?? ""}
              loading={priority ? undefined : "lazy"}
              fetchPriority={priority ? "high" : undefined}
              className="h-full w-full object-cover"
            />
          ) : null}
        </div>
        {hasText(photo?.caption) ? (
          <figcaption className="pt-2 text-pretty text-muted-foreground">
            <PayloadRichText data={photo?.caption} />
          </figcaption>
        ) : null}
      </figure>
      {children}
    </div>
  );
}
