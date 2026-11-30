import { NextResponse, type NextRequest } from "next/server";
import { fetchPrinterMetadataCached } from "@/lib/bambu-cloud";
import { adminAutomationRequest, AutomationError } from "@/lib/printer-automation/auth";
import { capturePrinterImage } from "@/lib/printer-automation/bridge";
import { createHash } from "node:crypto";
import { checkSavedPrinterPhoto } from "@/lib/printer-automation/photo-check";
import { readPrinterPhotoView } from "@/lib/printer-automation/local-state";

export const runtime = "nodejs";
export const maxDuration = 130;
const openingSnapshots = new Map<string, ReturnType<typeof capturePhoto>>();

async function capturePhoto(printerId: string, snapshotOnly: boolean) {
  const image = await capturePrinterImage(printerId, snapshotOnly ? "manual-snapshot" : "camera-service");
  if (!snapshotOnly) await checkSavedPrinterPhoto(printerId, createHash("sha256").update(image.jpeg).digest("hex"));
  const photo = await readPrinterPhotoView(printerId);
  if (!photo || Date.parse(photo.capturedAt) < Date.parse(image.capturedAt)) {
    throw new AutomationError("Das neue Kamerabild konnte nicht gespeichert werden.", 503);
  }
  return photo;
}

function refreshOpeningPhoto(printerId: string) {
  const running = openingSnapshots.get(printerId);
  if (running) return running;
  const refresh = readPrinterPhotoView(printerId).then(photo => {
    const age = Date.now() - Date.parse(photo?.capturedAt ?? "");
    if (photo && age >= -2000 && age <= 5 * 60_000) return photo;
    return capturePhoto(printerId, true);
  }).finally(() => openingSnapshots.delete(printerId));
  openingSnapshots.set(printerId, refresh);
  return refresh;
}

export const POST = (request: NextRequest) => adminAutomationRequest(request, async () => {
  const printerId = request.nextUrl.searchParams.get("printerId");
  if (!printerId || !(await fetchPrinterMetadataCached()).some(p => p.id === printerId)) throw new AutomationError("Drucker nicht gefunden.", 404);
  const mode = request.nextUrl.searchParams.get("mode");
  const photo = mode === "refresh-on-open" ? await refreshOpeningPhoto(printerId) : await capturePhoto(printerId, mode === "snapshot");
  return NextResponse.json({ photo });
});
