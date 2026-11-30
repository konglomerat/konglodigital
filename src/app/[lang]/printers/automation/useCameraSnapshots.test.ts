// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useCameraSnapshots } from "./useCameraSnapshots";

it("continues after a camera fails and ignores overlapping clicks", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const requests: string[] = [];
  const replies: Array<(response: Response) => void> = [];
  vi.stubGlobal("fetch", (url: string) => {
    requests.push(new URL(url, "http://localhost").searchParams.get("printerId")!);
    return new Promise<Response>(resolve => replies.push(resolve));
  });
  let cameras!: ReturnType<typeof useCameraSnapshots>;
  function Dashboard() {
    const state = useCameraSnapshots();
    useEffect(() => { cameras = state; }, [state]);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(createElement(Dashboard)));
    let finished!: Promise<void>;
    await act(() => {
      finished = cameras.capture(["a", "b", "c", "a"]);
      void cameras.capture(["d"]);
    });
    expect(requests).toEqual(["a", "b"]);
    expect(cameras.results.c.status).toBe("queued");
    await act(async () => { replies[0](Response.json({ error: "offline" }, { status: 503 })); });
    expect(requests).toEqual(["a", "b", "c"]);
    const photo = { capturedAt: "2026-11-30T12:00:00Z" };
    await act(async () => {
      replies[1](Response.json({ photo }));
      replies[2](Response.json({ photo }));
      await finished;
    });
    expect(cameras.results.a).toEqual({ status: "failed", message: "offline" });
    expect(cameras.results.b).toEqual({ status: "done", capturedAt: photo.capturedAt });
    expect(cameras.results.c).toEqual(cameras.results.b);
    expect(cameras.busy).toBe(false);
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
