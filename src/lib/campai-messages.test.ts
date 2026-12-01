import { describe, expect, it } from "vitest";

import { buildCampaiMessage } from "./campai-messages";

describe("buildCampaiMessage", () => {
  it("adressiert genau einen Kontakt, ohne Tracking", () => {
    const contactId = "6ad9eb60659dc991a41563e1";
    const message = buildCampaiMessage({ contactId, subject: "Hallo", text: "A\n\nB" });
    expect(message.recipients).toEqual({ source: "contacts", selection: { ids: [contactId] } });
    expect(message.email.tracking).toBe(false);
    expect(message.textContent.de).toBe("A\n\nB");
  });

  it("baut ohne gültige Kontakt-ID keine Nachricht (ginge sonst an alle)", () => {
    expect(() => buildCampaiMessage({ contactId: "", subject: "Hallo" })).toThrow();
    expect(() => buildCampaiMessage({ contactId: "contact-1", subject: "Hallo" })).toThrow();
  });
});
