import { useMobileAppearance, useMobileColors } from "./theme";
import type { MessageKey } from "@doca/i18n";
import { BookOpen, FileCode2, FileText, Presentation, SquarePen, Table2 } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";
import type { Resource } from "./api";

export { splitTitleIcon } from "../../../packages/core/src/modules/resources/title-icon";

export const formatMessage: Record<Resource["format"], MessageKey> = {
  rich_text: "shell.type.rich",
  markdown: "shell.type.markdown",
  spreadsheet: "shell.type.sheet",
  presentation: "shell.type.slides",
  canvas: "shell.type.canvas",
};

export function ResourceIcon({
  resource, icon,
}: {
  resource: Pick<Resource, "kind" | "format">;
  icon: string | null;
}) {
  const colors = useMobileColors();
  const dark = useMobileAppearance() === "dark";
  const libraryIcon = { Icon: BookOpen, bg: colors.selected, ink: colors.accent };
  const formats = {
    rich_text: { Icon: FileText, bg: colors.selected, ink: colors.accent },
    markdown: { Icon: FileCode2, bg: colors.assistantSoft, ink: colors.assistantInk },
    spreadsheet: { Icon: Table2, bg: dark ? colors.successSurface : "#e6f4ed", ink: dark ? colors.success : "#257456" },
    presentation: { Icon: Presentation, bg: dark ? colors.warningSurface : "#fbf1df", ink: dark ? colors.warning : "#875417" },
    canvas: { Icon: SquarePen, bg: colors.assistantSoft, ink: colors.assistantInk },
  } satisfies Record<Resource["format"], typeof libraryIcon>;
  const { Icon, bg, ink } = resource.kind === "library" ? libraryIcon : formats[resource.format];
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.icon, { backgroundColor: icon ? colors.lineSoft : bg }]}
    >
      {icon ? <Text style={styles.emoji}>{icon}</Text> : <Icon size={19} color={ink} />}
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { width: 40, height: 40, borderRadius: 11, borderCurve: "continuous", alignItems: "center", justifyContent: "center" },
  emoji: { fontSize: 22 },
});
