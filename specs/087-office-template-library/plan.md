# Plan for [enterprise Office template import](spec.md)

Full change due to the deployment and administrator boundary and persisted native template content. Base 227dfcf1. Use the existing Office converters, [file exchange contract](../../docs/editor-file-exchange-contract.md) and the plugin's system library. No DDL or new server listener.

1. Check input quotas, document type, resources and conversion before any write. Resolve supported layout features in a temporary PPTX representation only.
2. Generate previews from converted content, map images to material references and validate before publication. Bind review to source digests. Serialize administrator operations and retain receipts on failures.
3. Test three formats, controlled failure, access and withdrawal. Document deployment, conversion limits, review and recovery.
