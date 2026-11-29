// Gesichter und Hände der Vereinsseite. Figuren aus doodle-figures-extra
// rendern nur hier auf dem Server, damit sie nicht ins Client-Bundle wandern.
import type { ComponentProps } from "react";

import Face from "@/components/knglmrt/Face";
import Hand from "@/components/knglmrt/Hand";
import { EXTRA_DOODLE_FIGURES } from "@/components/knglmrt/doodle-figures-extra";

const extra = (prefix: "Faces" | "Hands", number = 0) =>
  EXTRA_DOODLE_FIGURES[`${prefix}${String(number).padStart(2, "0")}`];

export function VereinFace(props: ComponentProps<typeof Face>) {
  return <Face {...props} doodle={extra("Faces", props.number)} />;
}

export function VereinHand(props: ComponentProps<typeof Hand>) {
  return <Hand {...props} doodle={extra("Hands", props.number)} />;
}
