// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { PhotoBedCheck, PrinterPhotoView } from "@/lib/printer-automation/types";
import LastPhoto from "./LastPhoto";

vi.mock("./InfoTip", () => ({ default: () => null }));

it("reads worker verdicts on refresh and checks an unreviewed frame only on click", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const capturedAt = new Date().toISOString();
  const check: PhotoBedCheck = { imageHash: "hash", capturedAt, checkedAt: capturedAt, model: "test",
    verdict: { state: "occupied", fullBedVisible: true, personOrHandVisible: false, platePresent: true, confidence: 1, reason: "Druckteil" } };
  const photo: PrinterPhotoView = { url: "/photo.jpg", capturedAt, sha256: check.imageHash, source: "camera-service", check: null };
  const api = vi.fn(async (_url: string, init: RequestInit) => Response.json(init.method === "POST" ? { check } : { photo }));
  vi.stubGlobal("fetch", api);
  const element = document.createElement("div");
  const root = createRoot(element);
  const render = (refreshedAt: string) => act(async () => root.render(createElement(LastPhoto, {
    printerId: "p1", name: "Test", refreshedAt, canCapture: true, now: Date.parse(capturedAt), camerasBusy: false, onSnapshot: async () => {},
  })));
  const methods = () => api.mock.calls.map(([, init]) => init.method ?? "GET");
  try {
    await render("1");
    expect(methods()).toEqual(["GET"]);
    const button = Array.from(element.querySelectorAll("button")).find(el => el.textContent === "Foto prüfen");
    await act(async () => button!.click());
    expect(methods()).toEqual(["GET", "POST"]);
    photo.sha256 = "worker";
    photo.check = { ...check, imageHash: photo.sha256 };
    await render("2");
    expect(element.textContent).toContain("Belegt");
    expect(methods()).toEqual(["GET", "POST", "GET"]);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
