
import { loadInventoryBlockItems } from "@/lib/inventory-block-server";
import { buildResourcePath } from "@/lib/resource-pretty-title";
import { buildShowcasePath } from "@/lib/showcase-path";
import { getServerI18n } from "@/i18n/server";
import { localizePathname } from "@/i18n/config";
import type { PayloadBlock } from "@/lib/payload-cms";
import { WERKBEREICH_GROUND, type WerkbereichTone } from "@/lib/werkbereiche";


const columns = { "2": "sm:grid-cols-2", "3": "sm:grid-cols-2 lg:grid-cols-3", "4": "sm:grid-cols-2 lg:grid-cols-4" };

/** So viele Projekte zeigt das Mosaik; alle weiteren hinter dem Link. */
const MOSAIC_LIMIT = 8;

export default async function InventoryBlock({ block, variant, pageTone = "rosa" }: {
  block: PayloadBlock;
  /** `section`: Fassung der Werkbereichsseiten (Projekte-Mosaik, Geräte-Raster). */
  variant?: "section";
  pageTone?: WerkbereichTone;
}) {
  const isShowcase = block.contentSource === "showcase";
  const { items, unavailable } = await loadInventoryBlockItems(block.tag ?? "", isShowcase ? "showcase" : "inventory");
  const { locale } = await getServerI18n();
  const heading = block.heading || (isShowcase ? "Hier entstanden" : "Inventar");
  const emptyText = unavailable
    ? `${isShowcase ? "Die Projekte sind gerade nicht abrufbar." : "Das Inventar ist gerade nicht erreichbar."} Bitte versuche es später erneut.`
    : !items.length
      ? isShowcase ? "Aktuell sind keine Projekte mit diesem Tag veröffentlicht." : "Aktuell sind keine passenden Inventargegenstände eingetragen."
      : null;
  const hrefOf = (item: (typeof items)[number]) =>
    localizePathname(isShowcase ? buildShowcasePath(item) : buildResourcePath(item), locale);

  if (variant === "section" && isShowcase) {
    // Projekte liegen auf dem Terrazzo-Grund des Bereichs; Kopf und Titel auf weißen Schildern.
    return <section className={`px-4 py-10 md:px-12 md:py-14 ${WERKBEREICH_GROUND[pageTone]} werk-ground-soft`}>
      <div className="max-w-[1040px]">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-3">
          <div className="flex max-w-[680px] flex-col gap-2 bg-card px-5 py-4">
            <h2>{heading}</h2>
            {block.description ? <p>{block.description}</p> : null}
          </div>
          <a href={localizePathname("/showcase", locale)} className="bg-card px-3 py-1.5 font-bold text-primary no-underline hover:text-[var(--ui-action-hover)]">
            Alle Projekte →
          </a>
        </div>
        {emptyText ? <p className="bg-card px-5 py-4">{emptyText}</p> : <div className="werk-mosaic">
          {items.slice(0, MOSAIC_LIMIT).map(item => <a key={item.id} href={hrefOf(item)}
            className="group relative block overflow-hidden bg-muted text-foreground no-underline">
            {item.image ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.image} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" />
            ) : null}
            <span className="absolute bottom-0 left-0 max-w-[calc(100%-24px)] bg-card px-3 py-2 font-bold group-hover:text-primary">{item.name} →</span>
          </a>)}
        </div>}
      </div>
    </section>;
  }

  if (variant === "section") {
    // Geräte aus dem Inventar: freigestellte Fotos in hellen Kacheln.
    return <section className="px-4 py-10 md:px-12 md:py-14">
      <div className="max-w-[1040px]">
        <div className="mb-7 flex max-w-[680px] flex-col gap-2">
          <h2>{heading}</h2>
          {block.description ? <p>{block.description}</p> : null}
        </div>
        {emptyText ? <p>{emptyText}</p> : <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(190px,1fr))]">
          {items.map(item => <a key={item.id} href={hrefOf(item)}
            className="group flex min-w-0 flex-col bg-card text-foreground no-underline shadow-[inset_0_0_0_1px_var(--border)] transition hover:shadow-[inset_0_0_0_1px_var(--foreground)]">
            <div className="aspect-square overflow-hidden p-2.5">
              {item.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.image} alt="" loading="lazy" className="h-full w-full object-contain" />
              ) : <div className="flex h-full items-center justify-center bg-muted text-muted-foreground">Noch kein Foto</div>}
            </div>
            <span className="border-t border-border px-3.5 pb-3.5 pt-2.5 font-bold [overflow-wrap:anywhere] group-hover:text-primary">{item.name}</span>
          </a>)}
        </div>}
      </div>
    </section>;
  }

  return <section className="knglmrt-border-t py-6">
    <h2 className="mb-4">{heading}</h2>
    {block.description && <p className="mb-5 max-w-[680px]">{block.description}</p>}
    {emptyText ? <p>{emptyText}</p>
      : <div className={`grid gap-4 ${columns[block.columnCount ?? "3"]}`}>
        {items.map(item => <a key={item.id} href={hrefOf(item)}
          className="knglmrt-terrazzo-hover knglmrt-border bg-card transition hover:bg-primary-soft">
          {item.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={item.image} alt={item.name} loading="lazy" className={`aspect-[4/3] w-full border-b border-border bg-white ${isShowcase ? "object-cover" : "object-contain"}`} />
          ) : <div className="flex aspect-[4/3] items-center justify-center border-b border-border bg-muted text-sm text-muted-foreground">Noch kein Foto</div>}
          <div className="p-4"><h3 className="text-lg">{item.name}</h3><span className="mt-2 block text-sm font-bold text-primary">{isShowcase ? "Projekt ansehen →" : "Im Inventar ansehen →"}</span></div>
        </a>)}
      </div>}
    {isShowcase && <a href={localizePathname("/showcase", locale)} className="mt-6 inline-block font-bold text-primary">Alle Projekte ansehen →</a>}
  </section>;
}
