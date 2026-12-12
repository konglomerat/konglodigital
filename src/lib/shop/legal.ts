// AGB und Widerrufsbelehrung (mit Muster-Widerrufsformular) als PDF für die
// Bestellbestätigung. § 312f Abs. 2 BGB verlangt, dass die Kundschaft den
// Vertragsinhalt samt Belehrung auf einem dauerhaften Datenträger bekommt —
// ein Link auf die Website reicht dafür nicht, weil sie sich ändern kann.
//
// Die Texte pflegt der Verein im CMS (Seiten „agb“ und „widerruf“, siehe
// SHOP_LEGAL_LINKS). Hier wird daraus der Stand zum Bestellzeitpunkt.
import "server-only";

import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";

import {
  loadPayloadPage,
  type PayloadPage,
  type PayloadRichTextNode,
} from "@/lib/payload-cms";
import type { SmtpAttachment } from "@/lib/smtp-mail";

import { SHOP_LEGAL_LINKS } from "./config";

type Block = { kind: "heading" | "paragraph" | "item"; text: string };

const nodeText = (node: PayloadRichTextNode): string => {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "linebreak") return "\n";
  if (node.type === "tab") return " ";
  return (node.children ?? []).map(nodeText).join("");
};

/** Rich Text (Lexical) in Absätze, Überschriften und Listenpunkte. */
const collectBlocks = (node: PayloadRichTextNode, blocks: Block[]) => {
  switch (node.type) {
    case "heading":
      blocks.push({ kind: "heading", text: nodeText(node) });
      return;
    case "paragraph":
    case "quote":
      blocks.push({ kind: "paragraph", text: nodeText(node) });
      return;
    case "listitem": {
      // Verschachtelte Listen stehen als Kinder im Listenpunkt.
      const own = (node.children ?? []).filter((child) => child.type !== "list");
      blocks.push({ kind: "item", text: own.map(nodeText).join("") });
      for (const child of node.children ?? []) {
        if (child.type === "list") collectBlocks(child, blocks);
      }
      return;
    }
    default:
      for (const child of node.children ?? []) collectBlocks(child, blocks);
  }
};

/** Alle Rich-Text-Felder einer Seite in Lesereihenfolge (Hero, dann Blöcke). */
const pageBlocks = (page: PayloadPage) => {
  const blocks: Block[] = [];
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    const record = value as Record<string, unknown>;
    const root = record.root as PayloadRichTextNode | undefined;
    if (root && typeof root === "object" && Array.isArray(root.children)) {
      collectBlocks(root, blocks);
      return;
    }
    for (const [key, child] of Object.entries(record)) {
      // Bilder, Links und Metadaten tragen keinen Vertragstext.
      if (key === "media" || key === "link" || key === "links" || key === "meta") continue;
      visit(child);
    }
  };
  visit(page.hero?.richText);
  visit(page.layout);
  return blocks
    .map((block) => ({ ...block, text: block.text.replace(/[ \t]+/g, " ").trim() }))
    .filter((block) => block.text);
};

// ---------------------------------------------------------------------- PDF

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 56;
const MARGIN_TOP = 60;
const MARGIN_BOTTOM = 56;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const BODY_SIZE = 10;
const COLOR_TEXT = rgb(0.13, 0.13, 0.13);
const COLOR_MUTED = rgb(0.36, 0.4, 0.44);

/** Helvetica kennt nur WinAnsi — typografische Zeichen ersetzen. */
const pdfSafeText = (value: string) =>
  value
    .replaceAll("€", "EUR")
    .replaceAll("–", "-")
    .replaceAll("—", "-")
    .replaceAll("„", '"')
    .replaceAll("“", '"')
    .replaceAll("”", '"')
    .replaceAll("‚", "'")
    .replaceAll("‘", "'")
    .replaceAll("’", "'")
    .replaceAll("…", "...")
    .replaceAll("•", "-")
    .replaceAll(" ", " ")
    .replaceAll(" ", " ")
    // Alles, was WinAnsi sonst nicht kann, fiele beim Einbetten auf die Nase.
    .replace(/[^\n\x20-\x7e -ÿ]/g, "?");

const wrapText = (text: string, font: PDFFont, size: number, maxWidth: number) => {
  const lines: string[] = [];
  for (const paragraph of pdfSafeText(text).split("\n")) {
    let current = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    lines.push(current);
  }
  return lines;
};

const renderPdf = async (title: string, subtitle: string, blocks: Block[]) => {
  const document = await PDFDocument.create();
  document.setTitle(title);
  document.setAuthor("Konglomerat e.V.");
  const regular = await document.embedFont(StandardFonts.Helvetica);
  const bold = await document.embedFont(StandardFonts.HelveticaBold);
  let page = document.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  let y = PAGE_HEIGHT - MARGIN_TOP;

  const write = (
    text: string,
    options: { font?: PDFFont; size?: number; color?: ReturnType<typeof rgb>; indent?: number } = {},
  ) => {
    const font = options.font ?? regular;
    const size = options.size ?? BODY_SIZE;
    const indent = options.indent ?? 0;
    for (const line of wrapText(text, font, size, CONTENT_WIDTH - indent)) {
      if (y - size < MARGIN_BOTTOM) {
        page = document.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
        y = PAGE_HEIGHT - MARGIN_TOP;
      }
      page.drawText(line, { x: MARGIN_X + indent, y, size, font, color: options.color ?? COLOR_TEXT });
      y -= size * 1.45;
    }
  };

  write(title, { font: bold, size: 16 });
  y -= 2;
  write(subtitle, { color: COLOR_MUTED });
  y -= 10;
  for (const block of blocks) {
    if (block.kind === "heading") {
      y -= 6;
      write(block.text, { font: bold, size: 11 });
    } else if (block.kind === "item") {
      write(`- ${block.text}`, { indent: 10 });
    } else {
      write(block.text);
    }
    y -= 4;
  }
  return document.save();
};

const LEGAL_DOCUMENTS = [
  { title: "Allgemeine Geschäftsbedingungen", filename: "AGB Konglomerat-Shop.pdf", path: SHOP_LEGAL_LINKS.agb },
  {
    title: "Widerrufsbelehrung und Muster-Widerrufsformular",
    filename: "Widerrufsbelehrung Konglomerat-Shop.pdf",
    path: SHOP_LEGAL_LINKS.widerruf,
  },
] as const;

/**
 * AGB und Widerrufsbelehrung als PDF-Anhänge. `missing` nennt, was sich nicht
 * laden ließ — die Mail geht trotzdem raus, der Verein bekommt Bescheid.
 */
export const loadShopLegalAttachments = async (): Promise<{
  attachments: SmtpAttachment[];
  missing: string[];
}> => {
  const stand = `Stand bei Bestellung: ${new Intl.DateTimeFormat("de-DE", {
    dateStyle: "long",
    timeZone: "Europe/Berlin",
  }).format(new Date())}`;
  const results = await Promise.all(
    LEGAL_DOCUMENTS.map(async (document) => {
      try {
        const page = await loadPayloadPage(document.path.replace(/^\//, ""));
        const blocks = page ? pageBlocks(page) : [];
        if (blocks.length === 0) return { document, attachment: null };
        const pdf = await renderPdf(document.title, `Konglomerat e.V. · ${stand}`, blocks);
        return {
          document,
          attachment: {
            filename: document.filename,
            content: pdf,
            contentType: "application/pdf",
          } satisfies SmtpAttachment,
        };
      } catch (error) {
        console.error(`[shop] ${document.title} nicht als PDF erzeugt`, error);
        return { document, attachment: null };
      }
    }),
  );
  return {
    attachments: results.flatMap((result) => (result.attachment ? [result.attachment] : [])),
    missing: results.filter((result) => !result.attachment).map((result) => result.document.title),
  };
};
