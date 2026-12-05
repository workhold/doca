import { StyleSheet, View } from "react-native";
import { ResourceList } from "../../src/resource-list";
import { useI18n } from "../../src/locale";
import { CreateResourceButton } from "../../src/resource-forms";

export default function Libraries() {
  const { t } = useI18n();
  return (
    <ResourceList
      params={{ scope: "libraries", kind: "library", sort: "updated_at", order: "desc" }}
      empty={t("mobile.libraries.empty")}
      header={<View style={styles.actions}><CreateResourceButton kind="library" /></View>}
    />
  );
}

const styles = StyleSheet.create({
  actions: { alignItems: "flex-end", paddingHorizontal: 18, paddingTop: 10 },
});
