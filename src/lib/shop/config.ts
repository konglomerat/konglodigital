// Feste Angaben des Shops, für Server und Browser. Was sich je Produkt
// ändert, steht im CMS; was für den ganzen Shop gilt, steht hier.

export const SHOP_PICKUP = {
  name: "Konglomerat e.V.",
  street: "Jagdweg 1–3",
  city: "01159 Dresden",
} as const;

export const SHOP_PICKUP_LINE = `${SHOP_PICKUP.name}, ${SHOP_PICKUP.street}, ${SHOP_PICKUP.city}`;

export const SHOP_CATEGORIES = [
  { key: "alle", label: "Alle Produkte" },
  { key: "schwibboegen", label: "Schwibbögen" },
  { key: "merch", label: "Merch" },
] as const;

export const SHOP_FILTERS = [
  { key: "alle", label: "Alle" },
  { key: "verfuegbar", label: "Verfügbar" },
  { key: "bald", label: "Bald erhältlich" },
] as const;

export type ShopCategoryKey = (typeof SHOP_CATEGORIES)[number]["key"];
export type ShopFilterKey = (typeof SHOP_FILTERS)[number]["key"];

/** Gilt, wenn ein Produkt im CMS keine eigenen Fragen hat. */
export const SHOP_DEFAULT_FAQ = [
  {
    question: "Kann ich meine Bestellung verschicken lassen?",
    answer:
      "Nein, wir versenden nicht. Du holst deine Bestellung bei uns im Konglomerat ab, Jagdweg 1–3 in Dresden.",
  },
  {
    question: "Wann kann ich abholen?",
    answer:
      "Sobald deine Bestellung bereitliegt, schreiben wir dir eine Mail mit den Abholzeiten.",
  },
  {
    question: "Wie kann ich bezahlen?",
    answer:
      "Online mit PayPal oder per Vorkasse-Überweisung. Bei Vorkasse legen wir deine Bestellung zurück, sobald das Geld da ist.",
  },
  {
    question: "Kann ich jemand anderen zum Abholen schicken?",
    answer: "Ja. Gib der Person einfach deine Bestellnummer mit.",
  },
  {
    question: "Kann ich so etwas auch selbst lasern?",
    answer:
      "Ja, mit einer Einweisung in der Laserwerkstatt. Komm vorbei oder schau in unsere Workshops.",
  },
];

/** Links in der Kasse. Die Seiten pflegt der Verein im CMS. */
export const SHOP_LEGAL_LINKS = {
  agb: "/agb",
  widerruf: "/widerruf",
  datenschutz: "/datenschutz",
} as const;

/**
 * Vorkasse: Zahlungsziel der Campai-Rechnung in Tagen. Einen Tag danach geht
 * eine Zahlungserinnerung mit Nachfrist raus; ist die um und Campai meldet
 * weiter einen offenen Betrag, wird die Bestellung storniert und gibt ihren
 * Bestand frei.
 */
export const VORKASSE_DUE_DAYS = 14;
export const VORKASSE_REMINDER_AFTER_DAYS = VORKASSE_DUE_DAYS + 1;
export const VORKASSE_GRACE_DAYS = 7;

/** Unbezahlte PayPal-Bestellungen halten den Bestand so lange fest. */
export const PAYPAL_RESERVATION_MINUTES = 120;

export const CART_STORAGE_KEY = "knglmrt-shop-cart-v1";
