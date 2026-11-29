// Kalender-Panel der Vereinsseite nach dem Entwurf „Verein“: die nächsten
// sieben Tage als Leiste, darunter die Termine. Der Abruf läuft hier auf dem
// Server; Auswahl und Filter macht VereinWeekView im Browser.
import type { ReactNode } from "react";

import Link from "next/link";

import { TIME_ZONE, getDayKey, getUpcomingEvents } from "../calendar/calendar-data";
import { formatTimeRange } from "./VereinCalendar";
import { VereinFace } from "./doodles";
import VereinWeekView, { type WeekDay } from "./VereinWeekView";

const DAYS = 7;

const weekday = new Intl.DateTimeFormat("de-DE", { timeZone: TIME_ZONE, weekday: "short" });
const dayOfMonth = new Intl.DateTimeFormat("de-DE", { timeZone: TIME_ZONE, day: "numeric" });
const month = new Intl.DateTimeFormat("de-DE", { timeZone: TIME_ZONE, month: "short" });

/** Heute und die sechs Tage danach, je zur Mittagszeit — so kippt kein Tag über die Zeitumstellung. */
const nextDays = (now = new Date()) => {
  const [year, monthIndex, day] = getDayKey(now).split("-").map(Number);
  return Array.from({ length: DAYS }, (_, index) => {
    const date = new Date(Date.UTC(year, monthIndex - 1, day + index, 12));
    return {
      key: getDayKey(date),
      weekday: weekday.format(date).replace(".", ""),
      day: dayOfMonth.format(date).replace(".", ""),
      month: month.format(date).replace(".", ""),
    };
  });
};

/** Google liefert im Ort die volle Anschrift; hier reicht der Name davor. */
const shortenLocation = (location?: string) => location?.split(",")[0]?.trim() || undefined;

function WeekPanel({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col border border-foreground bg-card">
      <div className="flex items-end justify-between gap-3 px-5 pb-4 pt-6 md:px-6">
        <div>
          <p className="knglmrt-label text-primary">Kalender</p>
          <h3 className="font-[family-name:var(--font-display)] text-[length:var(--ui-size-section)] font-black leading-[var(--ui-line-section)]">
            Was ist los diese Woche?
          </h3>
        </div>
        <span aria-hidden="true" className="flex-none">
          <VereinFace number={28} size={76} title="" />
        </span>
      </div>
      {children}
    </div>
  );
}

export function VereinWeekSkeleton() {
  return (
    <WeekPanel>
      <div aria-hidden="true" className="grid animate-pulse grid-cols-7 border-y border-foreground">
        {Array.from({ length: DAYS }, (_, index) => (
          <span key={index} className={`h-[86px] ${index ? "border-l border-foreground" : ""}`} />
        ))}
      </div>
      <div aria-hidden="true" className="flex animate-pulse flex-col gap-3 px-6 py-5">
        <span className="h-4 w-2/3 bg-muted" />
        <span className="h-4 w-1/2 bg-muted" />
      </div>
      <span className="sr-only">Termine werden geladen.</span>
    </WeekPanel>
  );
}

export default async function VereinWeek() {
  let days: WeekDay[];
  try {
    const events = await getUpcomingEvents(DAYS);
    days = nextDays().map((day) => ({
      ...day,
      events: events
        .filter((event) => getDayKey(event.start) === day.key)
        .map((event) => ({
          id: event.id,
          time: formatTimeRange(event),
          title: event.summary,
          place: shortenLocation(event.location),
        })),
    }));
  } catch {
    return (
      <WeekPanel>
        <p className="border-t border-foreground px-6 py-5 text-muted-foreground">
          Die Termine sind gerade nicht abrufbar.{" "}
          <Link href="/calendar" className="font-bold text-primary">Zum Kalender →</Link>
        </p>
      </WeekPanel>
    );
  }
  return (
    <WeekPanel>
      <VereinWeekView days={days} />
    </WeekPanel>
  );
}
