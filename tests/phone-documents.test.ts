import { describe, expect, it } from "vitest";
import { dshDocumentHash, nextDshSource } from "@web/app/compact-workspace-route.js";
import {
  phonePresentation,
  selectedMatch,
} from "@web/features/documents/phone-document.js";
import { Doc, YjsDocument } from "@smartdoca/slate/yjs";
import { encodeRichAnchorPart } from "@core/modules/documents/codecs/rich-anchor.js";
import type { EditorFindMatch } from "@smartdoca/slate";

const id = "00000000-0000-4000-8000-000000000001";
describe("phone and DSH documents", () => {
  it("keeps DSH document links self-contained across panes and preserves other targets", () => {
    const document = "#/r/" + id;
    const target = dshDocumentHash(document + "?comment=c", true);
    expect(target).toBe(document + "?comment=c&from=dsh&layout=compact");
    expect(nextDshSource(target, "", false)).toBe(true);
    expect(dshDocumentHash(target, true)).toBe(target);
    expect(dshDocumentHash(document, false)).toBe(document);
    for (const path of ["#/m/r/" + id, "#/documents", "#/auth/complete", document + "?layout=full", document + "?from=other"]) {
      expect(dshDocumentHash(path, true)).toBe(path);
    }
  });
  it("keeps the DSH origin through list, login and document navigation without treating ordinary compact tabs as DSH", () => {
    expect(nextDshSource("#/documents?layout=compact", "", false)).toBe(false);
    expect(
      nextDshSource("#/documents?from=dsh&layout=compact", "", false),
    ).toBe(true);
    expect(nextDshSource("#/auth/complete", "", true)).toBe(true);
    expect(nextDshSource("#/r/" + id, "", true)).toBe(true);
    expect(nextDshSource("#/r/" + id + "?layout=full", "", true)).toBe(false);
    expect(nextDshSource("#/r/" + id + "?from=dsh", "", false)).toBe(false);
    expect(nextDshSource("#/r/" + id, "?from=dsh&layout=compact", false)).toBe(
      true,
    );
    expect(nextDshSource("#/m/r/" + id, "", true)).toBe(false);
  });
  const web = { embedded: false, touch: true, narrow: true, dsh: false };
  for (const editor of [true, false])
    for (const ai of [true, false]) {
      it(`keeps independent phone options editor=${editor}, ai=${ai} on Web and embedded documents`, () => {
        for (const surface of [
          web,
          { ...web, embedded: true, narrow: false, touch: false },
        ]) {
          expect(phonePresentation(surface, { editor, ai })).toMatchObject({
            phone: true,
            editor,
            ai,
          });
        }
      });
    }
  it("does not give a narrow desktop, DSH or a wide tablet phone controls", () => {
    for (const surface of [
      { ...web, touch: false },
      { ...web, dsh: true },
      { ...web, narrow: false },
    ]) {
      expect(
        phonePresentation(surface, { editor: true, ai: true }),
      ).toMatchObject({ phone: false, editor: false, ai: false });
    }
  });
});

it("finds the exact selected occurrence in its own block and refuses stale or commented ranges", () => {
  const runtime = new YjsDocument(new Doc());
  try {
    runtime.initialize([
      { id: "a", type: "paragraph", children: [{ text: "same same" }] },
      { id: "b", type: "paragraph", children: [{ text: "same same" }] },
    ]);
    const match = (blockId: string, start: number): EditorFindMatch => ({
      id: blockId + start,
      blockId,
      text: "same",
      start,
      end: start + 4,
      revision: 1,
      kind: "text",
      range: {
        anchor: { path: [blockId === "a" ? 0 : 1, 0], offset: start },
        focus: { path: [blockId === "a" ? 0 : 1, 0], offset: start + 4 },
      },
    });
    const matches = [match("a", 5), match("b", 0), match("b", 5)] as const;
    const anchor = {
      ...encodeRichAnchorPart(runtime.createCommentAnchor("b", 5, 9)),
      epochId: "e",
    };
    const overlapping = encodeRichAnchorPart(
      runtime.createCommentAnchor("b", 3, 6),
    );
    expect(selectedMatch(runtime, anchor, matches[0], [])).toBeUndefined();
    expect(selectedMatch(runtime, anchor, matches[1], [])).toBeUndefined();
    expect(selectedMatch(runtime, anchor, null, [])).toBeUndefined();
    expect(selectedMatch(runtime, anchor, matches[2], [])).toBe(matches[2]);
    expect(
      selectedMatch(runtime, anchor, matches[2], [JSON.stringify(overlapping)]),
    ).toBeUndefined();
    expect(selectedMatch(runtime, anchor, matches[2], ["bad"])).toBeUndefined();
    runtime.editText("b", 6, 1, "X");
    expect(selectedMatch(runtime, anchor, matches[2], [])).toBeUndefined();
  } finally {
    runtime.destroy();
    runtime.doc.destroy();
  }
});
