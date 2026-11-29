// Skelett der Vereinsseite: Kopf mit Text links und Foto rechts — wie die
// fertige Seite, damit beim Nachladen nichts springt.
import {
  PageSkeleton,
  SkeletonParagraph,
  SkeletonTitle,
} from "../components/PageSkeleton";

export default function Loading() {
  return (
    <PageSkeleton>
      <div className="mx-auto grid w-full max-w-[1200px] items-center gap-14 md:px-5 md:pt-6 lg:grid-cols-2">
        <div className="flex flex-col gap-6">
          <SkeletonTitle />
          <SkeletonParagraph lines={2} />
          <SkeletonParagraph lines={3} />
        </div>
        <div aria-hidden="true" className="aspect-[4/3] w-full max-w-[460px] animate-pulse justify-self-center bg-muted" />
      </div>
    </PageSkeleton>
  );
}
