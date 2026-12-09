# Fixed-length numeric arrays in AI tool schemas

**Level**: standard
**Status**: accepted
**Created**: 2026-12-09
**Decision**: Publish fixed-length homogeneous coordinate arrays using the established tool schema representation and verify the chat payload produced by every supported provider preset.

## Scope

Doca 0.3.18 includes available image tools on the first model request. On the production instance with image editing enabled, DeepSeek rejected the tuple-array value of the `items` keyword in `image_edit.referenceCrops[].box`. The same crop declaration is used by related image editing tools. The rejection also prevented plain-text chat from starting.

This update corrects the model-facing declaration at its source. The tool arguments remain arrays of the same length, element constraints and order. Existing tool validation continues to enforce coordinate order. Use the same representation for any other homogeneous coordinate tuple exposed as an AI tool input within this scope.

## Acceptance

- **AC-001**: Crop and segmentation tool inputs expose a single numeric item schema with their fixed array lengths. Validation still rejects invalid lengths, out-of-range coordinates and reversed boxes.
- **AC-002**: The installed SDK sends compatible input schemas through OpenAI and Azure Responses and Chat Completions, Anthropic Messages, Gemini function declarations and the Chat Completions transport used by the other provider presets.
- **AC-003**: The tagged release builds from the verified source. The released image starts on the production Doca instance, and a real DeepSeek chat with image tools available completes.

## Design

Apply the same equivalent JSON Schema metadata already used for image polygon points. Keep tuple validation where the application consumes coordinates. Verify the emitted provider bodies with a mock upstream, and verify real model traffic separately wherever the deployment has the appropriate credentials and model capability. See [AI execution boundaries](../../docs/ai-efficiency.md#ai-供应商接入).

## Tasks

- [x] T001 Audit model-facing coordinate declarations and correct the equivalent schema metadata. AC-001.
- [x] T002 Run the provider transport and coordinate input regressions. AC-001, AC-002.
- [ ] T003 Release the verified source and confirm the production upgrade and a DeepSeek chat. AC-003.

## Validation

**Result**: partial

The 0.3.18 incident reproduced with the production configuration in isolation. When the four affected crop declarations were represented as arrays with a single numeric item schema and length four, the same request completed and returned `OK`.

- AC-001 and AC-002 passed locally. The draft-07 contract check and all 18 provider request tests detected tuple-array `items` on the previous source. With the fix, 251 tests passed across provider transports, input validation, image mask flows and image adapters. The tests use the installed SDKs with simulated endpoints.
- AC-003 verification uses the tag workflows and the production service after publication.
