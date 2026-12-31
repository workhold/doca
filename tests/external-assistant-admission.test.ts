import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  admitExternalAssistant,
  canonicalExternalEndpoint,
  checkExternalAssistantReadiness,
  type SignedExternalAssistantDescriptor,
} from "@server/services/ai/runtime/external-admission.js";

const endpoint = "https://assistant.example.test/turn";
const descriptor = {
  assistantId: "reference.reader",
  packageVersion: "1.0.0",
  runtimeType: "external",
  supportedDocaSdkRange: "^0.2.0",
  capabilities: ["job-execute"],
  modelRequirements: ["chat"],
  toolNamespaces: ["document_read"],
  requiredPermissions: ["document.read"],
  memoryScope: "none",
  approvalPolicy: "host",
  uiEntryPoints: [],
  deploymentMode: "external-process",
  descriptorVersion: 1,
  protocolVersion: "1",
  endpoint,
  dataDestination: "host-mediated",
  readinessRequirements: ["host"],
};

const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey
  .export({ type: "spki", format: "pem" })
  .toString();

function signed(
  payloadValue: unknown,
  overrides: Partial<SignedExternalAssistantDescriptor> = {},
) {
  const payload = JSON.stringify(payloadValue);
  return {
    descriptorVersion: 1 as const,
    signerId: "publisher.test",
    payload,
    signature: sign(
      null,
      Buffer.from(payload, "utf8"),
      keys.privateKey,
    ).toString("base64url"),
    payloadSha256: createHash("sha256")
      .update(Buffer.from(payload, "utf8"))
      .digest("hex"),
    ...overrides,
  } satisfies SignedExternalAssistantDescriptor;
}

const trust = {
  signerKeys: { "publisher.test": publicKey },
  endpoints: [{ origin: "https://assistant.example.test", path: "/turn" }],
  docaSdkVersion: "0.2.0",
};

describe("external assistant admission", () => {
  it("verifies the exact signed UTF-8 payload and endpoint allowlist", () => {
    const admission = admitExternalAssistant(signed(descriptor), trust);
    expect(admission.endpoint).toBe(endpoint);
    expect(admission.signerId).toBe("publisher.test");
    expect(
      checkExternalAssistantReadiness(admission, {
        availableModelSlots: ["chat"],
        availableTools: ["document_read"],
      }),
    ).toMatchObject({ ok: true, reasonCodes: [] });
  });

  it("rejects a modified payload, unknown signer, incompatible sdk and endpoint", () => {
    const envelope = signed(descriptor);
    expect(() =>
      admitExternalAssistant(
        { ...envelope, payload: envelope.payload + " " },
        trust,
      ),
    ).toThrowError("descriptor_digest_mismatch");
    expect(() =>
      admitExternalAssistant(
        signed(descriptor, { signerId: "unknown" }),
        trust,
      ),
    ).toThrowError("untrusted_signer");
    expect(() =>
      admitExternalAssistant(
        signed({ ...descriptor, supportedDocaSdkRange: "^9.0.0" }),
        trust,
      ),
    ).toThrowError("sdk_range_not_supported");
    expect(() =>
      admitExternalAssistant(
        signed({ ...descriptor, endpoint: "https://other.example.test/turn" }),
        trust,
      ),
    ).toThrowError("endpoint_not_allowed");
    expect(() =>
      admitExternalAssistant(signed(descriptor), {
        ...trust,
        existingAssistantIds: new Set([descriptor.assistantId]),
      }),
    ).toThrowError("duplicate_assistant_id");
  });

  it("rejects unsafe endpoints and reserved or unapproved tools", () => {
    for (const value of [
      "http://assistant.example.test/turn",
      "https://user:secret@assistant.example.test/turn",
      "https://assistant.example.test/turn?x=1",
      "https://assistant.example.test/a/../turn",
      "https://169.254.169.254/turn",
    ])
      expect(canonicalExternalEndpoint(value)).toBeUndefined();
    expect(() =>
      admitExternalAssistant(
        signed({
          ...descriptor,
          endpoint: "https://assistant.example.test/admin/turn",
        }),
        trust,
      ),
    ).toThrowError("endpoint_not_allowed");
    expect(() =>
      admitExternalAssistant(
        signed({
          ...descriptor,
          toolNamespaces: ["document_create"],
        }),
        trust,
      ),
    ).toThrowError("invalid_tools");
  });

  it("reports unavailable model slots and tools without contacting the endpoint", () => {
    const admission = admitExternalAssistant(signed(descriptor), trust);
    expect(
      checkExternalAssistantReadiness(admission, {
        availableModelSlots: [],
        availableTools: [],
      }),
    ).toEqual({
      ok: false,
      reasonCodes: ["model_slot_unavailable", "tool_unavailable"],
      protocolVersion: "1",
    });
  });
});
