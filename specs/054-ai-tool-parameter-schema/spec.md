# Fixed-length numeric arrays in AI tool schemas

**Level**: standard
**Status**: verified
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
- [x] T003 Release the verified source and confirm the production upgrade and a DeepSeek chat. AC-003.

## Validation

**Result**: passed

The 0.3.18 incident reproduced with the production configuration in isolation. When the four affected crop declarations were represented as arrays with a single numeric item schema and length four, the same request completed and returned `OK`.

- AC-001 and AC-002 passed locally. The draft-07 contract check and all 18 provider request tests detected tuple-array `items` on the previous source. With the fix, 251 targeted tests and 171 related regression tests passed. The request tests use the installed SDKs with simulated endpoints and cover all 16 provider presets.
- AC-003 passed on Doca 0.3.19. The tag workflows published the release and the amd64 and arm64 images from revision `a587df7f873de04d369f4d4b809c83a3bd164c57`. The versioned tag and `latest` resolved to the verified image index at publication. [GitHub Release](https://github.com/workhold/doca/releases/tag/v0.3.19), [Docker Hub image](https://hub.docker.com/r/smartdoca/doca/tags?name=0.3.19).
- After deployment with the existing data volume, the production health endpoint reported version 0.3.19. Retrying the same synthetic chat that had failed on 0.3.18 with `deepseek-flash` and image tools available returned `OK` and completed. Live chat verification was scoped to the configured DeepSeek model.
