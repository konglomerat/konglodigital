// @vitest-environment jsdom
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import PrintControls from "./PrintControls";

it("binds pause, resume and confirmed cancellation to the displayed job", async () => {
  vi.stubGlobal("React", React);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const post = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ message: "Bestätigt" }));
  vi.stubGlobal("fetch", post);
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const el = document.createElement("div");
  const root = createRoot(el);
  const refresh = async () => {};
  const render = (paused: boolean, enabled = true) => act(() => root.render(createElement(PrintControls, {
    printer: { id: "p1", model: "P1S", name: "Werkstatt", progress: 10, updatedAt: "", status: paused ? "paused" : "printing",
      rawStatus: paused ? "PAUSE" : "RUNNING", jobName: "Deckel", controlJobKey: "task:42" }, enabled, refresh,
  })));
  const click = async (label: string) => {
    const button = Array.from(el.querySelectorAll("button")).find(b => b.textContent === label);
    expect(button).toBeDefined();
    await act(async () => button!.click());
  };
  try {
    await render(false);
    await click("Druck abbrechen"); expect(post).not.toHaveBeenCalled(); expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Deckel"));
    await click("Druck pausieren");
    await render(true); await click("Druck fortsetzen");
    confirm.mockReturnValue(true); await click("Druck abbrechen");
    await render(false, false); await click("Druck pausieren");
    expect(post.mock.calls.map(([, init]) => JSON.parse(init.body as string)))
      .toEqual(["pause", "resume", "stop"].map(action => ({ printerId: "p1", jobKey: "task:42", action })));
  } finally { await act(() => root.unmount()); confirm.mockRestore(); vi.unstubAllGlobals(); }
});
