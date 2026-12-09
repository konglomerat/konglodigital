"use client";

// Vergrößerte Ansicht der Produktbilder und Bauanleitungs-Schritte. Alle
// Bilder einer Produktseite bilden eine Reihe, durch die man blättern kann.
// Stil wie MediaLightboxGallery (Showcase).

/* eslint-disable @next/next/no-img-element */

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { faChevronLeft, faChevronRight, faXmark } from "@fortawesome/free-solid-svg-icons";

import Button from "@/components/knglmrt/Button";
import { cn } from "@/components/knglmrt/FieldShell";
import type { ShopImage } from "@/lib/shop/types";

import { ShopPicture } from "../ShopParts";

export type ShopLightboxImage = ShopImage & { caption?: string };

const OpenContext = createContext<(url: string) => void>(() => {});

export function ShopLightbox({
  images,
  children,
}: Readonly<{ images: ShopLightboxImage[]; children: ReactNode }>) {
  const [index, setIndex] = useState<number | null>(null);
  const active = index !== null ? images[index] : null;
  const step = (delta: number) =>
    setIndex((current) =>
      current === null ? 0 : (current + delta + images.length) % images.length,
    );

  useEffect(() => {
    if (index === null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setIndex(null);
      else if (images.length > 1 && event.key === "ArrowRight") step(1);
      else if (images.length > 1 && event.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKeyDown);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = overflow;
    };
    // step hängt nur von images.length ab
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, images.length]);

  const open = (url: string) => {
    const found = images.findIndex((image) => image.url === url);
    if (found >= 0) setIndex(found);
  };

  return (
    <OpenContext.Provider value={open}>
      {children}
      {active ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
          role="dialog"
          aria-modal="true"
          aria-label={active.caption ?? active.alt}
          onClick={() => setIndex(null)}
        >
          <Button
            type="button"
            kind="secondary"
            onClick={(event) => {
              event.stopPropagation();
              setIndex(null);
            }}
            className="absolute right-1 top-3 rounded-full !border-none !bg-transparent px-3 py-3 !text-xl font-semibold !text-white"
            icon={faXmark}
          >
            Schließen
          </Button>
          {images.length > 1 ? (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-4">
              <Button
                type="button"
                kind="secondary"
                onClick={(event) => {
                  event.stopPropagation();
                  step(-1);
                }}
                className="pointer-events-auto rounded-full !border-none !bg-transparent px-3 py-2 font-semibold !text-white/90"
                icon={faChevronLeft}
              >
                Zurück
              </Button>
              <Button
                type="button"
                kind="secondary"
                onClick={(event) => {
                  event.stopPropagation();
                  step(1);
                }}
                className="pointer-events-auto rounded-full !border-none !bg-transparent px-3 py-2 font-semibold !text-white/90"
                icon={faChevronRight}
                iconReverse
              >
                Weiter
              </Button>
            </div>
          ) : null}
          <figure
            className="m-0 flex max-w-[90vw] flex-col items-center gap-3"
            onClick={(event) => event.stopPropagation()}
          >
            <img
              src={active.url}
              alt={active.alt}
              className="max-h-[80vh] w-auto max-w-[min(90vw,1400px)] bg-white object-contain shadow-2xl"
            />
            {active.caption ? (
              <figcaption className="text-center text-pretty text-white">
                {active.caption}
              </figcaption>
            ) : null}
          </figure>
        </div>
      ) : null}
    </OpenContext.Provider>
  );
}

/** ShopPicture, das sich per Klick vergrößert (nur wenn ein Bild da ist). */
export function ZoomableShopPicture({
  image,
  placeholder,
  className,
}: Readonly<{
  image: ShopImage | null | undefined;
  placeholder: string;
  className?: string;
}>) {
  const open = useContext(OpenContext);
  if (!image) return <ShopPicture image={image} placeholder={placeholder} className={className} />;
  return (
    <button
      type="button"
      onClick={() => open(image.url)}
      aria-label={`${image.alt} vergrößern`}
      className={cn("group block w-full cursor-zoom-in p-0 text-left", className)}
    >
      <ShopPicture
        image={image}
        placeholder={placeholder}
        className="h-full"
        imgClassName="transition-transform duration-200 group-hover:scale-[1.03]"
      />
    </button>
  );
}
