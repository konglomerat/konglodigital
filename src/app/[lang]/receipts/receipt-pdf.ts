// Das PDF für selbst erstellte Belege: Eigenbeleg und Umbuchungsbeleg teilen
// sich Layout und Schriften, nur Titel und Kürzel unterscheiden sich.
import { jsPDF } from "jspdf";

export const associationName = "Konglomerat e.V.";

export type ReceiptValues = {
  reason: string;
  occasion: string;
  /** Berechnung oder Grundlage, eigener Abschnitt unter dem Anlass. */
  basis?: string;
  transactionDate: string;
  amount: string;
  /** Ohne Angabe vergibt das PDF selbst eine Nummer. */
  receiptNumber?: string;
  senderName: string;
  senderArea?: string;
  receiverName: string;
  receiverAccount?: string;
  receiverArea?: string;
  /** Wer den Beleg angelegt hat, eigene Zeile unter „An“. */
  createdBy?: string;
  /** Gesamtzahl der Seiten, wenn weitere Seiten angehängt werden. */
  totalPages?: number;
};

type ReceiptPdfKind = {
  title: string;
  /** Kürzel vor der Belegnummer, z. B. „EGB“. */
  numberPrefix: string;
  filePrefix: string;
  /** Steht vor `reason`. */
  reasonLabel: string;
  /** Beschriftung des Datums, Standard „Transaktionsdatum“. */
  dateLabel?: string;
};

export const EIGENBELEG_PDF: ReceiptPdfKind = {
  title: "Eigenbeleg",
  numberPrefix: "EGB",
  filePrefix: "eigenbeleg",
  reasonLabel: "Begründung",
};

// Deckblatt jeder Rückerstattung; die eingereichten Quittungen folgen als
// weitere Seiten im selben PDF.
export const RUECKERSTATTUNG_PDF: ReceiptPdfKind = {
  title: "Eigenbeleg",
  numberPrefix: "RR",
  filePrefix: "rueckerstattung",
  reasonLabel: "Begründung",
  dateLabel: "Belegdatum",
};

export const UMBUCHUNG_PDF: ReceiptPdfKind = {
  title: "Umbuchungsbeleg",
  numberPrefix: "UMB",
  filePrefix: "umbuchungsbeleg",
  reasonLabel: "Beleg für",
};

function getFormattedDate(value: string) {
  if (!value) {
    return "-";
  }

  const parsedDate = new Date(value);
  if (Number.isNaN(parsedDate.getTime())) {
    return value;
  }

  return parsedDate.toLocaleDateString("de-DE");
}

function normalizeValue(value?: string) {
  if (!value) {
    return "-";
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : "-";
}

export function createReceiptNumber(
  { numberPrefix }: ReceiptPdfKind,
  date: string,
) {
  const d = date ? new Date(date) : new Date();
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = String(d.getFullYear()).slice(-2);
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mi = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");
  return `${numberPrefix}${yy}${mm}${dd}${hh}${mi}${ss}`;
}

function formatAmount(value?: string) {
  if (!value || !value.trim()) return null;
  const normalized = value.trim().replace(",", ".");
  const num = Number.parseFloat(normalized);
  if (Number.isNaN(num)) return value.trim();
  return num.toLocaleString("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function buildPartyLine(name: string, ...details: (string | undefined)[]) {
  return [
    name,
    ...details
      .map((detail) => detail?.trim())
      .filter(Boolean)
      .map((detail) => `– ${detail} –`),
  ].join(" ");
}

async function loadLogoAsDataUrl(): Promise<string | null> {
  try {
    const response = await fetch("/branding/logo/konglodigital-logo.svg");
    const svgText = await response.text();
    const blob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);

    return await new Promise<string | null>((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(null);
          return;
        }

        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/png");
        URL.revokeObjectURL(url);
        resolve(dataUrl);
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    });
  } catch {
    return null;
  }
}

const fontCache = new Map<string, string>();

async function loadFontAsBase64(url: string): Promise<string> {
  if (fontCache.has(url)) return fontCache.get(url)!;
  const response = await fetch(url);
  const buffer = await response.arrayBuffer();
  const base64 = bytesToBase64(new Uint8Array(buffer));
  fontCache.set(url, base64);
  return base64;
}

async function registerFiraSansFonts(doc: jsPDF) {
  const fonts = [
    { file: "FiraSans-Regular.ttf", family: "FiraSans", style: "normal" },
    { file: "FiraSans-Bold.ttf", family: "FiraSans", style: "bold" },
    {
      file: "FiraSans-ExtraBold.ttf",
      family: "FiraSansExtraBold",
      style: "bold",
    },
    {
      file: "FiraSansCondensed-Regular.ttf",
      family: "FiraSansCondensed",
      style: "normal",
    },
    {
      file: "FiraSansCondensed-Bold.ttf",
      family: "FiraSansCondensed",
      style: "bold",
    },
  ];

  await Promise.all(
    fonts.map(async ({ file, family, style }) => {
      const base64 = await loadFontAsBase64(`/fonts/${file}`);
      doc.addFileToVFS(file, base64);
      doc.addFont(file, family, style);
    }),
  );
}

export async function createReceiptPdf(
  values: ReceiptValues,
  kind: ReceiptPdfKind,
) {
  const {
    title,
    filePrefix,
    reasonLabel,
    dateLabel = "Transaktionsdatum",
  } = kind;
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a5",
  });

  // ── Register Fira Sans fonts ──
  await registerFiraSansFonts(doc);

  const pageW = doc.internal.pageSize.getWidth(); // ~210
  const pageH = doc.internal.pageSize.getHeight(); // ~148
  const margin = 16;
  const contentW = pageW - margin * 2; // ~178
  const leftColW = contentW * 0.634; // ~113 – matches template 326.2/514.4
  const rightColX = margin + leftColW + 3;
  const belegnummer =
    values.receiptNumber || createReceiptNumber(kind, values.transactionDate);

  // ── colours (from template HTML) ──
  const dark: [number, number, number] = [34, 34, 34]; // #222222
  const dashColor: [number, number, number] = [67, 67, 67]; // #434343
  const muted: [number, number, number] = [102, 102, 102]; // #666666

  // ── helper: dashed separator line ──
  const drawDashedLine = (
    yPos: number,
    x1 = margin,
    x2 = margin + leftColW,
  ) => {
    doc.setDrawColor(...dashColor);
    doc.setLineWidth(0.5);
    const dashLen = 2;
    const gapLen = 1.5;
    let x = x1;
    while (x < x2) {
      const end = Math.min(x + dashLen, x2);
      doc.line(x, yPos, end, yPos);
      x = end + gapLen;
    }
  };

  // ── Row 1: Title (right-aligned in left column) ──
  let y = margin + 3;
  doc.setFont("FiraSansExtraBold", "bold");
  doc.setFontSize(18);
  doc.setTextColor(...dark);
  doc.text(title, margin + leftColW, y, { align: "right" });

  // ── Logo (top-right, spanning rows 1+2) ──
  const logoDataUrl = await loadLogoAsDataUrl();
  const logoW = 55;
  const logoH = 18;
  if (logoDataUrl) {
    doc.addImage(
      logoDataUrl,
      "PNG",
      pageW - margin - logoW,
      margin - 2,
      logoW,
      logoH,
    );
  }

  // ── Dashed line below title ──
  y += 3;
  drawDashedLine(y);

  // ── Row 2: Begründung / Von / An ──
  y += 6;
  doc.setFont("FiraSans", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...dark);
  doc.text(`${reasonLabel}: ${values.reason.toUpperCase()}`, margin, y);

  // Von:
  y += 8;
  doc.setFont("FiraSansCondensed", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...dark);
  doc.text("Von:", margin, y);
  doc.setFont("FiraSansCondensed", "normal");
  doc.setFontSize(10);
  const senderText = buildPartyLine(values.senderName, values.senderArea);
  const senderLines = doc.splitTextToSize(senderText, leftColW - 18);
  doc.text(senderLines, margin + 14, y);
  y += senderLines.length * 4.5 + 2;

  // An:
  doc.setFont("FiraSansCondensed", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...dark);
  doc.text("An:", margin, y);
  doc.setFont("FiraSansCondensed", "normal");
  doc.setFontSize(10);
  const receiverText = buildPartyLine(
    values.receiverName,
    values.receiverAccount,
    values.receiverArea,
  );
  const receiverLines = doc.splitTextToSize(receiverText, leftColW - 18);
  doc.text(receiverLines, margin + 14, y);
  y += receiverLines.length * 4.5 + 2;

  if (values.createdBy?.trim()) {
    doc.setFont("FiraSansCondensed", "bold");
    doc.setFontSize(10);
    doc.text("Erstellt von:", margin, y);
    doc.setFont("FiraSansCondensed", "normal");
    const creatorLines = doc.splitTextToSize(
      values.createdBy.trim(),
      leftColW - 24,
    );
    doc.text(creatorLines, margin + 22, y);
    y += creatorLines.length * 4.5 + 2;
  }
  y += 2;

  // ── Row 3: Anlass (left) | Gesamtbetrag + Datum (right) ──
  const row3Y = y + 2;

  // -- Left: Anlass --
  let leftY = row3Y;
  doc.setFont("FiraSansExtraBold", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...dark);
  doc.text("Anlass:", margin, leftY);
  leftY += 6;

  doc.setFont("FiraSansCondensed", "normal");
  doc.setFontSize(10);
  doc.setTextColor(...dark);
  const occasionLines = doc.splitTextToSize(
    normalizeValue(values.occasion),
    leftColW - 2,
  );
  doc.text(occasionLines, margin, leftY);
  leftY += occasionLines.length * 4.5 + 3;

  // Alles Weitere endet über der Fußzeile; was nicht passt, wird gekürzt.
  const footerRowY = pageH - margin - 14;
  const contentBottom = footerRowY - 6;

  // -- Grundlage --
  if (values.basis?.trim()) {
    doc.setFont("FiraSans", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...dark);
    doc.text("– Grundlage –", margin, leftY);
    leftY += 4.5;

    doc.setFont("FiraSansCondensed", "normal");
    doc.setFontSize(9);
    doc.setTextColor(...dark);
    const refLines = doc.splitTextToSize(
      values.basis.trim(),
      leftColW - 2,
    ) as string[];
    const lineHeight = 3.8;
    const maxLines = Math.max(
      1,
      Math.floor((contentBottom - leftY) / lineHeight) + 1,
    );
    const shownLines =
      refLines.length > maxLines
        ? [...refLines.slice(0, maxLines - 1), "…"]
        : refLines;
    doc.text(shownLines, margin, leftY, { lineHeightFactor: 1.2 });
  }

  // -- Right: Gesamtbetrag + Transaktionsdatum --
  let rightY = row3Y;
  doc.setFont("FiraSans", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...dark);
  doc.text("Gesamtbetrag", rightColX, rightY);
  rightY += 5.5;

  doc.setFont("FiraSans", "normal");
  doc.setFontSize(11);
  doc.setTextColor(...dark);
  doc.text(`${formatAmount(values.amount) ?? "-"} EURO`, rightColX, rightY);
  rightY += 9;

  doc.setFont("FiraSans", "bold");
  doc.setFontSize(11);
  doc.setTextColor(...dark);
  doc.text(dateLabel, rightColX, rightY);
  rightY += 5.5;

  doc.setFont("FiraSans", "normal");
  doc.setFontSize(11);
  doc.setTextColor(...dark);
  doc.text(getFormattedDate(values.transactionDate), rightColX, rightY);

  // ── Footer row: Belegnummer | Datum + Seite ──
  const creationDate = new Date().toLocaleDateString("de-DE");

  // Belegnummer
  doc.setFont("FiraSansExtraBold", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...dark);
  doc.text("Belegnummer:", margin, footerRowY);
  doc.setFont("FiraSans", "normal");
  doc.setFontSize(9);
  doc.text(` ${belegnummer}`, margin + 25, footerRowY);

  // Datum + Seite (right-aligned)
  doc.setFont("FiraSansExtraBold", "bold");
  doc.setFontSize(9);
  doc.setTextColor(...dark);
  doc.text("Datum:", pageW - margin - 32, footerRowY);
  doc.text("Seite:", pageW - margin - 32, footerRowY + 4.5);

  doc.setFont("FiraSans", "normal");
  doc.setFontSize(9);
  doc.text(creationDate, pageW - margin - 14, footerRowY);
  doc.text(
    `1/${Math.max(1, values.totalPages ?? 1)}`,
    pageW - margin - 14,
    footerRowY + 4.5,
  );

  // ── Organisation line at very bottom ──
  const orgY = pageH - margin - 1;
  doc.setFont("FiraSans", "normal");
  doc.setFontSize(6.5);
  doc.setTextColor(...muted);
  doc.text(
    "Konglomerat e.V. | Jagdweg 1–3, 01159 Dresden | vorstand@konglomerat.org",
    margin,
    orgY,
  );

  const fileDate =
    values.transactionDate || new Date().toISOString().slice(0, 10);
  const fileName = `${filePrefix}-${fileDate}.pdf`;
  const bytes = new Uint8Array(doc.output("arraybuffer"));
  return { fileName, bytes };
}

export function bytesToBase64(bytes: Uint8Array) {
  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}
