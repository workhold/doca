import { expect, it } from "vitest";
import { parseDocumentLink } from "../apps/mobile/src/document-link.js";

const origin = "https://doca.example:8443";
const id = "12345678-1234-5678-9abc-1234567890ab";
const token = "aB0_-".repeat(8) + "gH2";

it("opens direct and shared document links on the current Doca server", () => {
  expect(parseDocumentLink(`${origin}/#/r/${id}`, origin)).toEqual({ type: "document", id });
  expect(parseDocumentLink(`  #/m/r/${id}?find=project+plan  `, origin)).toEqual({ type: "document", id, find: "project plan" });
  expect(parseDocumentLink(`${origin}/#/s/${token}`, origin)).toEqual({ type: "share", token });
});

it("recognizes Web folder invitations and permission tickets only on the current server", () => {
  expect(parseDocumentLink(`${origin}/#/shared-files/join?token=${token}`, origin)).toEqual({ type: "folder-share", token });
  expect(parseDocumentLink(`#/tickets/${id}`, origin)).toEqual({ type: "ticket", id });
  expect(parseDocumentLink(`https://other.example/#/shared-files/join?token=${token}`, origin)).toEqual({ type: "otherServer" });
  expect(parseDocumentLink("#/shared-files/join?token=wrong", origin)).toEqual({ type: "invalid" });
  expect(parseDocumentLink("#/tickets/invalid", origin)).toEqual({ type: "invalid" });
});

it("rejects different hosts, schemes and ports, and unrelated routes", () => {
  for (const server of ["https://doca.example", "http://doca.example:8443", "https://other.example:8443", "//other.example:8443"])
    expect(parseDocumentLink(`${server}/#/r/${id}`, origin)).toEqual({ type: "otherServer" });
  for (const value of [
    "javascript:alert(1)",
    `https://user@doca.example:8443/#/r/${id}`,
    `${origin}/external/#/r/${id}`,
    "#/m/auth?ticket=sample",
    "#/s/not-a-share-token",
    "#/r/invalid",
  ]) expect(parseDocumentLink(value, origin)).toEqual({ type: "invalid" });
});
