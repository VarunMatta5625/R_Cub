import { describe, expect, it } from "vitest";
import { BUILTIN_NOTE_TEMPLATES, fillTemplate, needsTitle, withoutAttachments } from "./noteTemplates";

describe("note templates", () => {
  const at = new Date(2026, 11, 3, 9, 5);
  it("fills the placeholders literally", () => {
    expect(fillTemplate("{{title}} on {{date}} at {{time}} {{other}} {{title}}", "$& $1", at)).toBe("$& $1 on 2026-12-03 at 09:05 {{other}} $& $1");
  });
  it("asks for a title only when one is used", () => {
    expect(BUILTIN_NOTE_TEMPLATES.every((t) => needsTitle(t.body))).toBe(true);
    expect(needsTitle("{{date}}")).toBe(false);
  });
  it("leaves pictures and PDFs out of a saved template", () => {
    expect(withoutAttachments("a ![x|200](att:p.png) b [file](att:f.pdf#page=2) [web](https://x.y) end")).toBe("a  b  [web](https://x.y) end");
  });
});
