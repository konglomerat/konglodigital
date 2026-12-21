// Projekt als farbiges Label: Tönung der Hauspalette, davor das volle
// Farbquadrat. Die Schrift bleibt schwarz — auch im Dunkelmodus, weil die
// Tönungen hell bleiben.
import { cn } from "@/components/knglmrt/FieldShell";
import type { ProjectColor } from "@/lib/tasks/types";

export const LABEL_COLORS: Record<ProjectColor, { tint: string; mark: string; name: string }> = {
  pink: { tint: "var(--knglmrt-pink-30)", mark: "var(--knglmrt-pink-100)", name: "Rosa" },
  blau: { tint: "var(--knglmrt-blue-30)", mark: "var(--knglmrt-blue-100)", name: "Blau" },
  gelb: { tint: "var(--knglmrt-yellow-30)", mark: "var(--knglmrt-yellow-100)", name: "Gelb" },
  braun: { tint: "var(--knglmrt-brown-30)", mark: "var(--knglmrt-brown-100)", name: "Braun" },
  grau: { tint: "var(--knglmrt-dark-30)", mark: "var(--knglmrt-dark-100)", name: "Grau" },
};

export default function ProjectLabel({
  name,
  color,
  className,
}: {
  name: string;
  color: ProjectColor;
  className?: string;
}) {
  const tone = LABEL_COLORS[color];
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-1.5 px-2 py-0.5 text-[length:var(--ui-size-label)] font-bold leading-[18px] text-[var(--knglmrt-ink)]",
        className,
      )}
      style={{ background: tone.tint }}
    >
      <span aria-hidden="true" className="h-2 w-2 flex-none" style={{ background: tone.mark }} />
      <span className="truncate">{name}</span>
    </span>
  );
}
