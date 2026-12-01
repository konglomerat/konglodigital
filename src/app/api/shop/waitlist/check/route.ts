// Das CMS meldet hier, dass ein Produkt gespeichert wurde. Die Meldung enthält
// keine Daten und löst nur eine Prüfung aus: Ob Mails rausgehen, entscheidet
// der aktuelle Stand im CMS. Anfragen werden zusammengefasst, deshalb braucht
// die Route keinen Schlüssel.
import { requestWaitlistCheck } from "@/lib/shop/waitlist";

export const dynamic = "force-dynamic";

export const POST = () => {
  requestWaitlistCheck();
  return new Response(null, { status: 202 });
};
