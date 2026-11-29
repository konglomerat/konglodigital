"use client";

// Tagesleiste und Agenda des Kalender-Panels (VereinWeek). Ein Tag lässt
// sich antippen, dann zeigt die Agenda nur ihn; ein zweites Tippen hebt den
// Filter wieder auf.
import { useState } from "react";

import Link from "next/link";
import Face from "@/components/knglmrt/Face";

/** Ungefiltert zeigt die Agenda Tage, bis so viele Termine erreicht sind. */
const AGENDA_EVENTS = 6;

export type WeekEvent = { id: string; time: string; title: string; place?: string };
export type WeekDay = { key: string; weekday: string; day: string; month: string; events: WeekEvent[] };

export default function VereinWeekView({ days }: { days: WeekDay[] }) {
  const [selected, setSelected] = useState<string | null>(null);
  // Ungefiltert nur die nächsten Tage, bis etwa sechs Termine stehen; der Rest steht im Kalender.
  const withEvents = days.filter((day) => day.events.length);
  const agenda = selected
    ? withEvents.filter((day) => day.key === selected)
    : withEvents.filter((_, index) => withEvents.slice(0, index).reduce((sum, day) => sum + day.events.length, 0) < AGENDA_EVENTS);
  const hidden = withEvents.length - agenda.length;

  return (
    <>
      <div className="grid grid-cols-7 border-y border-foreground">
        {days.map((day, index) => {
          const isSelected = selected === day.key;
          const isToday = index === 0;
          const count = day.events.length;
          return (
            <button
              key={day.key}
              type="button"
              aria-pressed={isSelected}
              aria-label={`${day.weekday} ${day.day}. ${day.month}: ${count === 1 ? "1 Termin" : `${count} Termine`}`}
              onClick={() => setSelected(isSelected ? null : day.key)}
              className={`flex min-w-0 cursor-pointer flex-col items-center gap-0.5 px-0.5 pb-2.5 pt-3 transition-colors focus-visible:relative focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-[var(--ring)] ${
                index ? "border-l border-foreground" : ""
              } ${
                isSelected
                  ? "bg-primary text-primary-foreground"
                  : isToday
                    ? "bg-primary-soft hover:bg-[var(--knglmrt-pink-30)]"
                    : "bg-card hover:bg-primary-soft"
              }`}
            >
              <span className="knglmrt-label">{day.weekday}</span>
              <span className="font-[family-name:var(--font-display)] text-[length:var(--ui-size-section)] font-black leading-[var(--ui-line-section)]">
                {day.day}
              </span>
              <span className={`knglmrt-num ${count || isToday ? "" : "opacity-40"}`}>
                {isToday ? "heute" : count ? count : "·"}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-col">
        {agenda.map((day) => (
          <div
            key={day.key}
            className="grid grid-cols-[72px_minmax(0,1fr)] gap-4 border-b border-foreground px-5 py-4 md:px-6"
          >
            <div className="flex flex-col items-center self-start border border-foreground">
              <span className="knglmrt-label w-full bg-primary py-0.5 text-center text-primary-foreground">
                {day.weekday}
              </span>
              <span className="font-[family-name:var(--font-display)] text-[length:var(--ui-size-section)] font-black leading-[38px]">
                {day.day}
              </span>
              <span className="knglmrt-num pb-1">{day.month}</span>
            </div>
            <ul className="flex min-w-0 flex-col">
              {day.events.map((event) => (
                <li key={event.id} className="grid gap-x-3 py-1.5 sm:grid-cols-[140px_minmax(0,1fr)]">
                  <span className="knglmrt-num pt-0.5 text-primary">{event.time}</span>
                  <span className="min-w-0">
                    <span className="block font-bold [overflow-wrap:anywhere]">{event.title}</span>
                    {event.place ? <span className="block text-muted-foreground">{event.place}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
        {agenda.length === 0 ? (
          <div className="flex items-center gap-4 border-b border-foreground px-5 py-5 md:px-6">
            <span aria-hidden="true" className="flex-none">
              <Face number={6} size={72} title="" />
            </span>
            <p>
              {selected
                ? "An diesem Tag ist nichts eingetragen. Die Werkstätten sind trotzdem offen für Mitglieder."
                : "Diese Woche steht nichts im Kalender."}
            </p>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-4 md:px-6">
        <span className="knglmrt-label text-muted-foreground">
          {selected
            ? "Gefiltert · Tag erneut antippen"
            : hidden
              ? "Weitere Tage: oben antippen"
              : "Tag antippen zum Filtern"}
        </span>
        <Link href="/calendar" className="font-bold text-primary no-underline hover:text-[var(--ui-action-hover)]">
          Ganzer Kalender →
        </Link>
      </div>
    </>
  );
}
