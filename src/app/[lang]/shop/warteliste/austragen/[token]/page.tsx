// Austragen-Link der Warteliste (steht derzeit in keiner Mail). Löscht den Eintrag beim Öffnen —
// ein zweiter Klick findet nichts mehr und sagt das auch.
import type { Metadata } from "next";

import Button from "@/components/knglmrt/Button";
import Notice from "@/components/knglmrt/Notice";
import { deleteWaitlistByToken } from "@/lib/shop/store";

export const metadata: Metadata = {
  title: "Warteliste",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function ShopWaitlistUnsubscribePage({
  params,
}: Readonly<{ params: Promise<{ token: string }> }>) {
  const { token } = await params;
  const removed = await deleteWaitlistByToken(token).catch(() => null);

  return (
    <div className="flex max-w-[560px] flex-col items-start gap-5 pt-10 pb-12">
      <h1 className="m-0 font-display text-[length:var(--ui-size-title)] leading-[var(--ui-line-title)] font-black">
        Warteliste
      </h1>
      <Notice tone={removed ? "gelb" : "grau"} faceNumber={removed ? 22 : 14}>
        {removed
          ? `Erledigt: Du stehst nicht mehr auf der Warteliste für „${removed.productTitle}“. Deine Adresse haben wir gelöscht.`
          : "Diesen Eintrag gibt es nicht mehr – du bekommst von der Warteliste keine Mails."}
      </Notice>
      <Button href="/shop" kind="secondary">
        Zum Shop
      </Button>
    </div>
  );
}
