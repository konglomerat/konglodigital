import { describe, expect, it } from "vitest";

import {
  addDays,
  computeSalesTotals,
  formatIsoDate,
  offerValidityNote,
  parseEuroToCents,
  parseQuantity,
} from "./sales-document";

// Dieselben Positionen hat Campais finance/receipts/preview berechnet.
const positions = [
  { quantity: 2.5, unitAmount: 5000, taxRate: "19" as const },
  { quantity: 1, unitAmount: 1070, taxRate: "7" as const },
  { quantity: 1, unitAmount: 1000, taxRate: "0" as const },
];

describe("computeSalesTotals", () => {
  it("rechnet Nettopreise wie Campai", () => {
    expect(computeSalesTotals(positions, true)).toEqual({
      net: 14570,
      gross: 17020,
      taxes: [
        { rate: 19, amount: 2375 },
        { rate: 7, amount: 75 },
      ],
    });
  });

  it("rechnet Bruttopreise wie Campai", () => {
    expect(computeSalesTotals(positions, false)).toEqual({
      net: 14570 - 1996 - 70,
      gross: 14570,
      taxes: [
        { rate: 19, amount: 1996 },
        { rate: 7, amount: 70 },
      ],
    });
  });

  it("rundet je Steuersatz, nicht je Zeile", () => {
    const small = { quantity: 1, unitAmount: 3, taxRate: "19" as const };
    // Zeilenweise: 2 × round(0,57) = 2. Als Gruppe: round(1,14) = 1.
    expect(computeSalesTotals([small, small], true).gross).toBe(7);
  });

  it("kommt ohne Positionen aus", () => {
    expect(computeSalesTotals([], true)).toEqual({ net: 0, gross: 0, taxes: [] });
  });
});

describe("Eingaben", () => {
  it("liest Mengen mit Komma und Punkt, aber nicht 0", () => {
    expect(parseQuantity("2,5")).toBe(2.5);
    expect(parseQuantity(" 2.5 ")).toBe(2.5);
    expect(parseQuantity("0")).toBeNull();
    expect(parseQuantity("abc")).toBeNull();
  });

  it("liest Beträge in Cent", () => {
    expect(parseEuroToCents("12,50")).toBe(1250);
    expect(parseEuroToCents("19,99")).toBe(1999);
    expect(parseEuroToCents("12.50")).toBeNull();
    expect(parseEuroToCents("")).toBeNull();
  });
});

describe("Fristen", () => {
  it("zählt Tage über Monats- und Sommerzeitgrenzen", () => {
    expect(addDays("2026-12-20", 14)).toBe("2027-01-03");
    expect(addDays("2026-03-28", 2)).toBe("2026-03-30");
    expect(addDays("", 14)).toBe("");
  });

  it("formuliert die Gültigkeit", () => {
    expect(formatIsoDate("2026-12-14")).toBe("14.12.2026");
    expect(offerValidityNote("2026-12-14")).toBe(
      "Dieses Angebot gilt bis zum 14.12.2026.",
    );
  });
});
