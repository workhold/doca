import { useState } from "react";
import { FolderClosed } from "lucide-react";
import { api, type Resource } from "@web/shared/api.js";
import {
  ResourceBrowser,
  nativeTemplateFormat,
} from "@web/features/creation-resources/pickers.js";
import {
  TemplateManager,
  FormatTabs,
  TypeLabel,
} from "@web/features/creation-resources/template-library.js";
import type { TemplateSelection } from "@smartdoca/plugin-contracts";
import { useI18n } from "@web/shared/i18n.js";

export function TemplatePicker({
  format: initial,
  parentId,
  libraryId,
  close,
  created,
}: {
  format: Resource["format"] | "library" | "personal";
  parentId: string | null;
  libraryId: string | null;
  close: () => void;
  created: (id: string) => void;
}) {
  const { t } = useI18n();
  const fixed =
    initial === "library" || initial === "personal" ? undefined : initial;
  const [format, setFormat] = useState(fixed);
  const [personal, setPersonal] = useState(initial === "personal"),
    [creating, setCreating] = useState(false);
  async function create(
    type: Resource["format"],
    template?: TemplateSelection,
  ) {
    if (creating) return;
    setCreating(true);
    try {
      const card = template
        ? await api<{ title: string }>(
            "/creation-resources/templates/describe",
            "POST",
            template.ref,
          )
        : undefined;
      const resource = await api<Resource>("/resources", "POST", {
        kind: "document",
        format: type,
        title: card?.title ?? t("resources.untitled"),
        parentId,
        libraryId,
        ...(template ? { template } : {}),
      });
      created(resource.id);
    } catch (e) {
      setCreating(false);
      throw e;
    }
  }
  if (personal)
    return (
      <TemplateManager
        fixed={fixed}
        close={close}
        back={() => setPersonal(false)}
        use={(row) =>
          create(row.format, {
            ref: {
              providerId: "doca.templates.personal",
              id: row.id,
              revision: String(row.revision),
            },
            parameters: {},
          })
        }
      />
    );
  return (
    <ResourceBrowser
      kind="templates"
      key={format ?? "all"}
      libraryTools={
        <div className="tl-picker-tools">
          {fixed ? (
            <TypeLabel format={fixed} />
          ) : (
            <FormatTabs value={format} change={setFormat} />
          )}
          <button disabled={creating} onClick={() => setPersonal(true)}>
            <FolderClosed size={16} />
            {t("templates.openMine")}
          </button>
        </div>
      }
      contract={
        format ? { id: "doca.document." + format, version: 1 } : undefined
      }
      contentType={
        format
          ? {
              id: "doca.native." + format,
              version: format === "presentation" ? 2 : 1,
            }
          : undefined
      }
      close={creating ? () => {} : close}
      blank={fixed ? () => create(fixed) : undefined}
      choose={(selection, item) => {
        const f = nativeTemplateFormat(item);
        if (!f || (fixed && f !== fixed))
          throw Error(t("templates.unsupported"));
        return create(f, selection);
      }}
    />
  );
}
