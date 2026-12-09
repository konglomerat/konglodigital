import type { Metadata } from "next";

import RessortPage from "../RessortPage";

export const metadata: Metadata = {
  title: "Shop",
};

export default function ShopRessortPage() {
  return (
    <RessortPage
      title="Shop"
      subTitle="Bestellungen abwickeln, Warteliste benachrichtigen, Gutscheine verwalten. Produkte, Preise und Status pflegt ihr im CMS unter Shop-Produkte."
      links={[
        {
          href: "/admin/shop/bestellungen",
          label: "Bestellungen",
          description: "Zahlung prüfen, Abholung ankündigen, abgeholt markieren.",
        },
        {
          href: "/admin/shop/warteliste",
          label: "Warteliste",
          description: "Wer auf welches Produkt wartet – und alle benachrichtigen, sobald es da ist.",
        },
        {
          href: "/admin/shop/gutscheine",
          label: "Gutscheine",
          description: "Rabattcodes für die Kasse anlegen und abschalten.",
        },
      ]}
    />
  );
}
