import SalesDocumentForm from "./SalesDocumentForm";

// Das vorausgefüllte Datum muss vom Aufruf kommen, nicht vom Build.
export const dynamic = "force-dynamic";

/** Heute in Berlin als YYYY-MM-DD — vom Server, damit die Hydration passt. */
const todayInBerlin = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(
    new Date(),
  );

// Rechnung oder Angebot — umschalten lässt es sich oben auf der Seite.
export default function SalesDocumentPage() {
  return <SalesDocumentForm today={todayInBerlin()} />;
}
