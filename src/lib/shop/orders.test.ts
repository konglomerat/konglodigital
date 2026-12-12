import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const products = vi.hoisted(() => ({ list: [] as unknown[] }));

vi.mock("./products", () => ({
  loadShopProductsFresh: async () => products.list,
}));
vi.mock("./campai", () => ({}));
vi.mock("./mails", () => ({}));
vi.mock("./paypal", () => ({}));
vi.mock("./store", () => ({}));

import { priceCart, readCartLines, readCheckoutInput, validateCheckout } from "./orders";
import type { ShopProduct } from "./types";

const product = (overrides: Partial<ShopProduct> = {}): ShopProduct => ({
  id: "p1",
  slug: "refugees-welcome",
  title: "Refugees Welcome",
  subtitle: "",
  teaser: "",
  category: "schwibboegen",
  status: "available",
  priceCents: 2500,
  stock: null,
  remaining: null,
  maxPerOrder: 10,
  costCenter2: 59,
  images: [],
  shareImage: null,
  variants: [],
  description: [],
  specs: [],
  faq: [],
  buildIntro: "",
  buildSteps: [],
  buildPdfUrl: null,
  safetyNote: "",
  ...overrides,
});

describe("Kasse prüfen", () => {
  const valid = {
    firstName: "Ada",
    lastName: "Lovelace",
    email: " Ada@Example.org ",
    phone: "",
    addressLine: "Jagdweg 1",
    zip: "01159",
    city: "Dresden",
    pickupConfirmed: true,
    termsAccepted: true,
    paymentMethod: "vorkasse",
  };

  it("nimmt vollständige Angaben an und schreibt die E-Mail klein", () => {
    const input = readCheckoutInput(valid);
    expect(input.email).toBe("ada@example.org");
    expect(validateCheckout(input)).toEqual({});
  });

  it("verlangt Anschrift, Abholung und AGB", () => {
    const errors = validateCheckout(
      readCheckoutInput({ ...valid, zip: "1159", pickupConfirmed: false, termsAccepted: "yes" }),
    );
    expect(Object.keys(errors).sort()).toEqual(["pickupConfirmed", "termsAccepted", "zip"]);
  });

  it("fällt bei unbekannter Zahlart auf PayPal zurück", () => {
    expect(readCheckoutInput({ ...valid, paymentMethod: "bitcoin" }).paymentMethod).toBe("paypal");
  });
});

describe("Warenkorb nachrechnen", () => {
  beforeEach(() => {
    products.list = [product()];
  });

  it("verwirft kaputte Zeilen", () => {
    expect(
      readCartLines([
        { productId: "p1", variant: "", qty: 2 },
        { productId: "", qty: 1 },
        { productId: "p1", qty: 0 },
        "quatsch",
      ]),
    ).toEqual([{ productId: "p1", variant: "", qty: 2 }]);
  });

  it("nimmt den Preis aus dem CMS, nicht aus dem Browser", async () => {
    const result = await priceCart([{ productId: "p1", variant: "", qty: 3 }]);
    expect(result).toEqual({
      ok: true,
      totalCents: 7500,
      stock: {},
      items: [
        {
          productId: "p1",
          slug: "refugees-welcome",
          title: "Refugees Welcome",
          variant: "",
          unitCents: 2500,
          qty: 3,
          costCenter2: 59,
        },
      ],
    });
  });

  it("lehnt nicht verfügbare Produkte ab", async () => {
    products.list = [product({ status: "soon" })];
    const result = await priceCart([{ productId: "p1", variant: "", qty: 1 }]);
    expect(result.ok).toBe(false);
  });

  it("achtet auf Restbestand über alle Zeilen", async () => {
    products.list = [
      product({ remaining: 3, variants: [{ label: "Motiv 1", image: null }, { label: "Motiv 2", image: null }] }),
    ];
    const result = await priceCart([
      { productId: "p1", variant: "Motiv 1", qty: 2 },
      { productId: "p1", variant: "Motiv 2", qty: 2 },
    ]);
    expect(result).toEqual({ ok: false, error: "Von Refugees Welcome sind nur noch 3 Stück da." });
  });

  it("verlangt eine gültige Variante", async () => {
    products.list = [product({ variants: [{ label: "Motiv 1", image: null }] })];
    const result = await priceCart([{ productId: "p1", variant: "Motiv 9", qty: 1 }]);
    expect(result.ok).toBe(false);
  });
});
