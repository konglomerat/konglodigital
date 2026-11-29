"use client";

// Warenkorb des Shops. Im localStorage liegen nur Produkt-ID, Variante und
// Menge; Preise, Namen und Verfügbarkeit kommen aus den Produkten, die das
// Shop-Layout vom Server mitgibt. So zeigt ein alter Warenkorb nie einen
// veralteten Preis — und die Kasse rechnet auf dem Server ohnehin neu.
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { CART_STORAGE_KEY } from "@/lib/shop/config";
import { isPurchasable, type CartLine, type ShopProduct } from "@/lib/shop/types";

export type CartRow = CartLine & {
  key: string;
  product: ShopProduct;
  unitCents: number;
  totalCents: number;
  /** Nicht mehr kaufbar (Status geändert, ausverkauft): rot markieren. */
  unavailable: boolean;
};

type ShopCartValue = {
  ready: boolean;
  products: ShopProduct[];
  rows: CartRow[];
  count: number;
  totalCents: number;
  add: (productId: string, variant: string, qty: number) => void;
  setQty: (key: string, qty: number) => void;
  remove: (key: string) => void;
  clear: () => void;
  /** Für die Bestellung: nur was es noch gibt. */
  lines: CartLine[];
};

const ShopCartContext = createContext<ShopCartValue | null>(null);

const lineKey = (line: Pick<CartLine, "productId" | "variant">) =>
  `${line.productId}::${line.variant}`;

// Der localStorage ist die einzige Quelle; Tabs und Komponenten hören über
// useSyncExternalStore mit. Ohne localStorage (privater Modus) bleibt der
// Warenkorb im Speicher, bis die Seite neu lädt.
const CART_EVENT = "knglmrt-shop-cart";
let memoryFallback = "[]";

const readRaw = () => {
  try {
    return localStorage.getItem(CART_STORAGE_KEY) ?? "[]";
  } catch {
    return memoryFallback;
  }
};

const writeRaw = (value: string) => {
  memoryFallback = value;
  try {
    localStorage.setItem(CART_STORAGE_KEY, value);
  } catch {
    // privater Modus
  }
  window.dispatchEvent(new Event(CART_EVENT));
};

const subscribe = (onChange: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key === CART_STORAGE_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(CART_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(CART_EVENT, onChange);
  };
};

const parseLines = (raw: string): CartLine[] => {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((entry) => entry as Partial<CartLine>)
      .filter(
        (entry): entry is CartLine =>
          typeof entry.productId === "string" &&
          typeof entry.variant === "string" &&
          typeof entry.qty === "number" &&
          entry.qty > 0,
      );
  } catch {
    return [];
  }
};

const readStoredLines = () => parseLines(readRaw());

export function ShopCartProvider({
  products,
  children,
}: Readonly<{ products: ShopProduct[]; children: ReactNode }>) {
  // Auf dem Server (und beim ersten Rendern) gibt es keinen Warenkorb: null.
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const ready = raw !== null;
  const lines = useMemo(() => (raw === null ? [] : parseLines(raw)), [raw]);

  const persist = useCallback((next: CartLine[]) => writeRaw(JSON.stringify(next)), []);

  const byId = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );

  const rows = useMemo<CartRow[]>(
    () =>
      lines
        .map((line) => {
          const product = byId.get(line.productId);
          if (!product) return null;
          const unitCents = product.priceCents ?? 0;
          return {
            ...line,
            key: lineKey(line),
            product,
            unitCents,
            totalCents: unitCents * line.qty,
            unavailable: !isPurchasable(product),
          };
        })
        .filter((row): row is CartRow => Boolean(row)),
    [byId, lines],
  );

  const add = useCallback(
    (productId: string, variant: string, qty: number) => {
      const product = byId.get(productId);
      const max = product?.maxPerOrder ?? 10;
      const current = readStoredLines();
      const key = lineKey({ productId, variant });
      const index = current.findIndex((line) => lineKey(line) === key);
      const next = [...current];
      if (index >= 0) {
        next[index] = { ...next[index], qty: Math.min(max, next[index].qty + qty) };
      } else {
        next.push({ productId, variant, qty: Math.min(max, qty) });
      }
      persist(next);
    },
    [byId, persist],
  );

  const setQty = useCallback(
    (key: string, qty: number) =>
      persist(
        readStoredLines().map((line) =>
          lineKey(line) === key ? { ...line, qty: Math.max(1, qty) } : line,
        ),
      ),
    [persist],
  );

  const remove = useCallback(
    (key: string) => persist(readStoredLines().filter((line) => lineKey(line) !== key)),
    [persist],
  );

  const clear = useCallback(() => persist([]), [persist]);

  const value = useMemo<ShopCartValue>(() => {
    const available = rows.filter((row) => !row.unavailable);
    return {
      ready,
      products,
      rows,
      count: rows.reduce((sum, row) => sum + row.qty, 0),
      totalCents: available.reduce((sum, row) => sum + row.totalCents, 0),
      add,
      setQty,
      remove,
      clear,
      lines: available.map(({ productId, variant, qty }) => ({ productId, variant, qty })),
    };
  }, [add, clear, products, ready, remove, rows, setQty]);

  return <ShopCartContext.Provider value={value}>{children}</ShopCartContext.Provider>;
}

export const useShopCart = () => {
  const value = useContext(ShopCartContext);
  if (!value) throw new Error("useShopCart braucht den ShopCartProvider.");
  return value;
};
