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
  trustedDescriptors: [
    {
      assistantId: descriptor.assistantId,
      packageVersion: descriptor.packageVersion,
      payloadSha256: createHash("sha256")
        .update(Buffer.from(JSON.stringify(descriptor), "utf8"))
        .digest("hex"),
    },
  ],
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
        availablePermissions: ["document.read"],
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
        {
          ...trust,
          trustedDescriptors: [
            {
              assistantId: descriptor.assistantId,
              packageVersion: descriptor.packageVersion,
              payloadSha256: createHash("sha256")
                .update(
                  Buffer.from(
                    JSON.stringify({
                      ...descriptor,
                      supportedDocaSdkRange: "^9.0.0",
                    }),
                    "utf8",
                  ),
                )
                .digest("hex"),
            },
          ],
        },
      ),
    ).toThrowError("sdk_range_not_supported");
    expect(() =>
      admitExternalAssistant(
        signed({ ...descriptor, endpoint: "https://other.example.test/turn" }),
        {
          ...trust,
          trustedDescriptors: [
            {
              assistantId: descriptor.assistantId,
              packageVersion: descriptor.packageVersion,
              payloadSha256: createHash("sha256")
                .update(
                  Buffer.from(
                    JSON.stringify({
                      ...descriptor,
                      endpoint: "https://other.example.test/turn",
                    }),
                    "utf8",
                  ),
                )
                .digest("hex"),
            },
          ],
        },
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
      "https://assistant.example.test/turn?",
      "https://assistant.example.test/turn#",
      "https://assistant.example.test/a/../turn",
      "https://assistant.example.test/admin/turn",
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
        availablePermissions: [],
      }),
    ).toEqual({
      ok: false,
      reasonCodes: [
        "model_slot_unavailable",
        "tool_unavailable",
        "permission_unavailable",
      ],
      protocolVersion: "1",
    });
  });

  it("uses standard semver ranges and pins the admitted descriptor tuple", () => {
    const payload = JSON.stringify({
      ...descriptor,
      supportedDocaSdkRange: ">=0.2.0 <1.0.0",
    });
    const envelope = signed({
      ...descriptor,
      supportedDocaSdkRange: ">=0.2.0 <1.0.0",
    });
    const digest = createHash("sha256")
      .update(Buffer.from(payload, "utf8"))
      .digest("hex");
    const admitted = admitExternalAssistant(
      { ...envelope, payload, payloadSha256: digest },
      {
        ...trust,
        trustedDescriptors: [
          { ...trust.trustedDescriptors[0]!, payloadSha256: digest },
        ],
      },
    );
    expect(admitted.descriptor.endpoint).toBe(endpoint);
    expect(() =>
      admitExternalAssistant(
        signed({ ...descriptor, supportedDocaSdkRange: "^0.2.0" }),
        { ...trust, docaSdkVersion: "0.2.1" },
      ),
    ).not.toThrow();
    expect(() =>
      admitExternalAssistant(
        signed({ ...descriptor, supportedDocaSdkRange: "~0.2.0" }),
        {
          ...trust,
          docaSdkVersion: "0.2.5",
          trustedDescriptors: [
            {
              ...trust.trustedDescriptors[0]!,
              payloadSha256: createHash("sha256")
                .update(
                  Buffer.from(
                    JSON.stringify({
                      ...descriptor,
                      supportedDocaSdkRange: "~0.2.0",
                    }),
                    "utf8",
                  ),
                )
                .digest("hex"),
            },
          ],
        },
      ),
    ).not.toThrow();
    expect(() =>
      admitExternalAssistant(
        signed({ ...descriptor, supportedDocaSdkRange: "^0.2.0" }),
        { ...trust, docaSdkVersion: "0.3.0" },
      ),
    ).toThrowError("sdk_range_not_supported");
    expect(() =>
      admitExternalAssistant(signed(descriptor), {
        ...trust,
        trustedDescriptors: [],
      }),
    ).toThrowError("untrusted_descriptor");
  });

  it("rejects duplicate and unknown descriptor fields", () => {
    const raw = JSON.stringify(descriptor).replace(
      /\}$/,
      ',"assistantId":"duplicate"}',
    );
    const payloadSha256 = createHash("sha256")
      .update(Buffer.from(raw, "utf8"))
      .digest("hex");
    const envelope = {
      descriptorVersion: 1 as const,
      signerId: "publisher.test",
      payload: raw,
      signature: sign(null, Buffer.from(raw, "utf8"), keys.privateKey).toString(
        "base64url",
      ),
      payloadSha256,
    } satisfies SignedExternalAssistantDescriptor;
    expect(() =>
      admitExternalAssistant(
        {
          ...envelope,
          payload: raw,
          payloadSha256,
        },
        trust,
      ),
    ).toThrowError("duplicate_descriptor_key");
    expect(() =>
      admitExternalAssistant(
        signed({ ...descriptor, privateKey: "secret" }),
        trust,
      ),
    ).toThrowError("unknown_descriptor_field");
    expect(() =>
      admitExternalAssistant(
        signed({ ...descriptor, dataDestination: "remote" }),
        trust,
      ),
    ).toThrowError("invalid_descriptor");
  });
});
