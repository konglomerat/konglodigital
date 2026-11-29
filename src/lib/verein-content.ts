// Inhalt der Vereinsseite als CMS-Blöcke, in der Reihenfolge des Entwurfs
// „Verein“ (Claude Design). Dieselben Blöcke tragen den Fallback ohne CMS
// (src/app/[lang]/verein/page.tsx); das Skript
// apps/cms/scripts/arrange-verein-page.mjs bringt die CMS-Seite in dieselbe
// Reihenfolge (VEREIN_BLOCK_ORDER) und ergänzt den Hero-Text.
//
// Wie benachbarte Blöcke zu Sektionen werden, steht in
// src/app/[lang]/verein/VereinBlocks.tsx.
//
// Keine Pfad-Aliase und nur `import type`: das CMS-Skript lädt die Datei
// direkt mit Node (Type Stripping).
import type { PayloadBlock, PayloadLink, PayloadRichText, PayloadRichTextNode } from "./payload-cms";

const textNode = (text: string): PayloadRichTextNode => ({
  type: "text", version: 1, text, format: 0, detail: 0, mode: "normal", style: "",
});

const p = (text: string): PayloadRichTextNode => ({
  type: "paragraph", version: 1, direction: "ltr", format: "", indent: 0,
  children: [textNode(text)],
});

const h = (tag: "h2" | "h3" | "h4", text: string): PayloadRichTextNode => ({ ...p(text), type: "heading", tag });

const rt = (...children: PayloadRichTextNode[]): PayloadRichText => ({
  root: { type: "root", version: 1, direction: "ltr", format: "", indent: 0, children },
});

const link = (label: string, url: string, outline = false): PayloadLink => ({
  type: "custom",
  label,
  url,
  appearance: outline ? "outline" : "default",
  newTab: false,
});

export const VEREIN_TITLE = "Konglomerat e.V.";
export const VEREIN_SUBTITLE = "Werkzeuge teilen. Wissen weitergeben. Gemeinsam etwas bewegen.";

/** Kopf der Seite: Überschrift (h4) = Dachzeile, Absätze = Text, Links = Tasten. */
export const VEREIN_HERO = {
  richText: rt(
    h("h4", "Makerspace · Dresden · seit 2015"),
    p("Rund 800 m² offene Werkstätten, ehrenamtlich und selbstorganisiert. Komm vorbei, schau dich um, bau was."),
  ),
  links: [
    { link: link("Vorbeikommen", "/calendar") },
    { link: link("Mitglied werden", "/registration", true) },
  ],
};

/**
 * Die zwei Fotos der früheren Galerie „Gemeinsam lernen und arbeiten“:
 * je ein Medienblock, angepinnt neben dem Block davor. `galleryIndex` ist
 * die Stelle in der Galerie, `caption` wird zur Bildunterschrift des Mediums.
 */
export const VEREIN_PHOTOS = [
  { blockName: "Foto: Werkzeuge nutzen", galleryIndex: 1, caption: "Werkzeuge nutzen und eigene Vorhaben umsetzen." },
  { blockName: "Foto: Wissen teilen", galleryIndex: 0, caption: "Wissen teilen und voneinander lernen." },
] as const;

export const VEREIN_GALLERY_NAME = "Gemeinsam lernen und arbeiten";

/**
 * Reihenfolge der Blöcke im Entwurf, über ihren Blocknamen im CMS.
 * Nur benachbarte Blöcke werden zu einer Sektion: Text + Orte,
 * Aufruf + Kalender, Fragen + Dokumente; ein Medienblock pinnt sich an den
 * Text oder Kalender davor.
 */
export const VEREIN_BLOCK_ORDER = [
  "Menschen im Rosenwerk",
  "Zusammen mehr möglich machen.",
  "Unsere Orte und Projekte",
  "Mitmachen",
  "Teilen, reparieren, weiterdenken.",
  VEREIN_PHOTOS[0].blockName,
  "Verein unterstützen",
  "Aktuelle Termine im Konglomerat",
  VEREIN_PHOTOS[1].blockName,
  "Fragen zum Verein",
  "Vereinsdokumente",
  "Kontakt zum Verein",
] as const;

const card = (title: string, text: string, label: string, url: string) => ({
  title,
  description: rt(p(text)),
  enableLink: true,
  link: link(label, url),
});

/** Ein Absatz als Rich Text — für die Bildunterschriften im CMS-Skript. */
export const richTextParagraph = (text: string): PayloadRichText => rt(p(text));

/** Die Blöcke der Vereinsseite ohne CMS — Fotos fehlen hier, die Plätze bleiben Terrazzo. */
export function vereinDefaultBlocks(): PayloadBlock[] {
  return [
    {
      blockType: "content",
      blockName: "Zusammen mehr möglich machen.",
      columns: [{
        size: "full",
        enableLink: false,
        richText: rt(
          h("h2", "Zusammen mehr möglich machen."),
          p("Wir teilen Werkzeuge, Räume und Wissen. Wir bauen, reparieren, experimentieren – und helfen Menschen dabei, eigene Ideen umzusetzen."),
          p("Unser gemeinsamer Werkstattort ist das Rosenwerk am Jagdweg. Dazu kommen Projekte und Räume, die Begegnung und gemeinsames Gestalten auch außerhalb der Werkstatt möglich machen."),
        ),
      }],
    },
    {
      blockType: "cardGrid",
      blockName: "Unsere Orte und Projekte",
      columnCount: "2",
      introContent: rt(
        h("h2", "Viele Orte. Ein gemeinsamer Gedanke."),
        p("Raum zum Selbermachen, für Kultur und Begegnung in der Nachbarschaft."),
      ),
      cards: [
        card("Rosenwerk", "Unser Werkstattverbund am Jagdweg: Maschinen, Material und Menschen für kleine Versuche und große Vorhaben.", "Rosenwerk", "/werkbereiche"),
        card("FOR:UM", "Ein mobiles Forum für den öffentlichen Raum. Gemeinsam diskutieren, Stadt gestalten.", "FOR:UM", "/werkbereiche/forum"),
        card("Änderei", "Ein selbstorganisierter Raum in Altlöbtau für Kunst, Austausch und gemeinsame Aktivitäten.", "Änderei", "/werkbereiche/aenderei"),
        card("VHC", "Kultur und Nachbarschaft im Neuen Volkshaus Cotta – mit Räumen, Veranstaltungen und eigenen Projekten.", "VHC", "/werkbereiche/vhc"),
      ],
    },
    {
      blockType: "cardGrid",
      blockName: "Mitmachen",
      columnCount: "3",
      introContent: rt(
        h("h2", "Dein Platz im Konglomerat."),
        p("Drei Wege rein – alle ohne Vorkenntnisse."),
      ),
      cards: [
        card("Erst einmal kennenlernen", "Besuche eine offene Werkstatt oder eine Veranstaltung. Auf den Werkbereichsseiten findest du Kontakte, Angebote und den Weg zur Einweisung.", "Offene Termine", "/calendar"),
        card("Mitglied werden", "Du möchtest regelmäßig dabei sein und den Verein mittragen? Hier geht es zum Mitgliedsantrag, Beiträge findest du auf der Tarifseite.", "Zum Antrag", "/registration"),
        card("Zeit und Ideen einbringen", "Hilf in einem Werkbereich mit, teile dein Wissen oder bring ein eigenes Projekt ein. Schreib uns, was du gern machen möchtest.", "Schreib uns", "mailto:vorstand@konglomerat.org"),
      ],
    },
    {
      blockType: "content",
      blockName: "Teilen, reparieren, weiterdenken.",
      columns: [{
        size: "full",
        enableLink: false,
        richText: rt(
          h("h2", "Teilen, reparieren, weiterdenken."),
          p("Nicht jedes Werkzeug muss in jedem Haushalt liegen. Gemeinsam nutzen wir Ausstattung, verwenden Material weiter und reparieren Dinge."),
          p("Wir sind Teil des Verbunds Offener Werkstätten und arbeiten mit Initiativen aus Kultur, Nachbarschaft und Materialkreisläufen zusammen. So werden aus einzelnen Ideen gemeinsame Vorhaben."),
        ),
      }],
    },
    { blockType: "mediaBlock", blockName: VEREIN_PHOTOS[0].blockName, media: { caption: rt(p(VEREIN_PHOTOS[0].caption)) } },
    {
      blockType: "cta",
      blockName: "Verein unterstützen",
      richText: rt(
        h("h2", "Hilf mit, diese Räume zu erhalten."),
        p("Offene Werkstätten brauchen Menschen, die sie tragen: mit Zeit, Wissen oder Geld. Wenn du fördern, spenden oder mit uns zusammenarbeiten möchtest, melde dich beim Vorstand."),
      ),
      links: [
        { link: link("Unterstützung anbieten", "mailto:vorstand@konglomerat.org") },
        { link: link("Beiträge & Tarife", "/tarife", true) },
      ],
    },
    { blockType: "appSlot", blockName: "Aktuelle Termine im Konglomerat", slot: "calendarUpcoming" },
    { blockType: "mediaBlock", blockName: VEREIN_PHOTOS[1].blockName, media: { caption: rt(p(VEREIN_PHOTOS[1].caption)) } },
    {
      blockType: "accordion",
      blockName: "Fragen zum Verein",
      heading: "Gut zu wissen.",
      items: [
        { title: "Muss ich Mitglied sein, um mitzumachen?", content: rt(p("Nein. Offene Werkstätten und Veranstaltungen kannst du ohne Mitgliedschaft besuchen. Für die regelmäßige Nutzung der Maschinen lohnt sich eine Mitgliedschaft.")) },
        { title: "Brauche ich Vorkenntnisse?", content: rt(p("Nein. Für jede Maschine gibt es eine Einweisung im jeweiligen Werkbereich.")) },
        { title: "Wie organisiert sich der Verein?", content: rt(p("Ehrenamtlicher Vorstand, Mitgliederversammlung und selbstverwaltete Werkbereiche.")) },
        { title: "Kann ich mit einer Gruppe oder Initiative mitmachen?", content: rt(p("Ja. Schreib dem Vorstand, was ihr vorhabt – wir finden gemeinsam einen Rahmen.")) },
        { title: "Sind die Räume barrierefrei erreichbar?", content: rt(p("Teilweise. Schreib uns vorab, dann klären wir, was für dich passt.")) },
      ],
    },
    {
      blockType: "downloads",
      blockName: "Vereinsdokumente",
      introContent: rt(
        h("h2", "So ist der Verein organisiert."),
        p("Ehrenamtlicher Vorstand, eine Mitgliederversammlung pro Jahr und Werkbereiche, die sich selbst verwalten. Alles Weitere steht in den Ordnungen."),
      ),
      items: [
        { label: "Vereinssatzung", url: "/dokumente/satzung.pdf", newTab: true },
        { label: "Beitragsordnung", url: "/dokumente/beitragsordnung.pdf", newTab: true },
        { label: "Geschäftsordnung", url: "/dokumente/geschaeftsordnung.pdf", newTab: true },
      ],
    },
    {
      blockType: "contact",
      blockName: "Kontakt zum Verein",
      heading: "Sprich uns an.",
      introContent: rt(p("Fragen zu Verein, Mitgliedschaft oder Kooperationen? Schreib dem Vorstand. Für Maschinen und Einweisungen wende dich direkt an den Werkbereich.")),
      address: "Konglomerat e.V. · Rosenwerk\nJagdweg 1–3\n01159 Dresden\n\nMit besten Grüßen\nDie vielen Gesichter des Konglomerat e.V.",
      email: "vorstand@konglomerat.org",
      links: [{ link: link("Werkbereiche & Kontakte", "/werkbereiche", true) }],
    },
  ];
}
