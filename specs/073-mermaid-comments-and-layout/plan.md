# Mermaid comments and layout plan

**Spec** [Mermaid comments and rich-text layout](spec.md)

Extend Slate’s existing code-selection methods to both native inputs. A plain source mirror measures the textarea range. Revealing an anchor in diagram-only mode opens the source locally. The Yjs runtime resolves the stored relative positions against the chart’s current source slot. Doca registers Mermaid with its existing atomic-block comment flow and uses the chart source for the canonical block quote. Use the existing comment composer, route, and permission checks.

Use proportional containment in the diagram-only preview. Keep the shared pane height so switches stay stable. Apply the heading’s typography to its ordered number through the existing heading and list styles.

Verify real browser geometry and threads in a separate Doca instance with SQLite test documents. Build and pack the updated Slate source for local verification. The Doca release gate requires a published exact npm version before updating the production dependency pin.
