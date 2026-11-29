import { MobileNavigationArea } from "../../src/plugins/navigation";
import { Tabs } from "expo-router";
import { BookOpen, FolderOpen, Home, Sparkles } from "lucide-react-native";
import { IconButton } from "react-native-paper";
import { useAppDrawer } from "../../src/app-drawer";
import { colors } from "../../src/chrome";
import { useI18n } from "../../src/locale";
import {
  mobilePluginMessage,
  mobilePluginRegistry,
} from "../../src/plugins/registry";

export default function TabsLayout() {
  const drawer = useAppDrawer();
  const { locale } = useI18n();
  const librariesTab =
    mobilePluginRegistry.tabs.getByConflictKey("libraries");
  const filesTab = mobilePluginRegistry.tabs.getByConflictKey("files");
  return (
    <Tabs
      tabBar={() => null}
      screenOptions={{
        headerTintColor: colors.ink,
        headerStyle: { backgroundColor: "#fff" },
        headerShadowVisible: false,
        sceneStyle: { backgroundColor: colors.bg },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.muted,
        tabBarStyle: { backgroundColor: "#fff", borderTopColor: colors.lineSoft },
        headerRight: () => <MobileNavigationArea slot="mobile.topRight" horizontal />,
        headerLeft: () => <IconButton icon="menu" onPress={drawer.open} />,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "首页",
          tabBarIcon: ({ color, size }) => <Home color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="libraries"
        options={{
          title: librariesTab
            ? mobilePluginMessage(locale, librariesTab.labelKey)
            : "知识库",
          tabBarIcon: ({ color, size }) => <BookOpen color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="files"
        options={{
          title: filesTab
            ? mobilePluginMessage(locale, filesTab.labelKey)
            : "文件",
          tabBarIcon: ({ color, size }) => <FolderOpen color={color} size={size} />,
        }}
      />
      <Tabs.Screen
        name="ai"
        options={{
          title: "AI",
          tabBarIcon: ({ color, size }) => <Sparkles color={color} size={size} />,
        }}
      />
    </Tabs>
  );
}
