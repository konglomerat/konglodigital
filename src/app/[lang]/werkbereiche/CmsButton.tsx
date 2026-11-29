import Button, { type ButtonKind } from "@/components/knglmrt/Button";
import { resolvePayloadLinkHref, type PayloadLink } from "@/lib/payload-cms";

/** Ein CMS-Link als DS-Taste. Ohne `kind` entscheidet die CMS-Darstellung. */
export default function CmsButton({
  link,
  primary = false,
  kind,
}: {
  link?: PayloadLink | null;
  primary?: boolean;
  kind?: ButtonKind;
}) {
  const href = resolvePayloadLinkHref(link);
  if (!href || !link?.label) return null;
  return (
    <Button
      href={href}
      kind={kind ?? (primary || link.appearance !== "outline" ? "primary" : "secondary")}
      target={link.newTab ? "_blank" : undefined}
      rel={link.newTab ? "noreferrer" : undefined}
    >
      {link.label}
    </Button>
  );
}
