import { createThemedStyles, useMobileColors } from "./theme";
import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { UserRound } from "lucide-react-native";
import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { avatars } from "../../../packages/core/src/modules/identity/avatar-choices";
import type { Appearance } from "../../../packages/core/src/shared/appearance";
import { api } from "./api";
import { assetImageSource } from "./asset-image";
import { useAuth } from "./auth";

import type { Session } from "./session";

export type Profile = {
  profileName: string;
  avatarUrl?: string;
  editable: { displayName: boolean; avatar: boolean };
  fields: { displayName: { enabled: boolean; required: boolean }; avatar: { enabled: boolean } };
  preferences: {
    avatar: string;
    avatar_asset_id: string | null;
    theme: Appearance;
    density: "comfortable" | "compact";
    default_sort: string;
    sort_order: string;
    version: number;
  };
  user: { id: string; public_id?: string; display_name: string };
};

export function useAccountProfile() {
  const { session } = useAuth();
  return useQuery({
    queryKey: ["me", session?.origin],
    enabled: !!session,
    queryFn: ({ signal }) => api<Profile>("/me", { session, signal }),
  });
}

export function AccountAvatar({
  profile, session, size, preview,
}: {
  profile?: Profile;
  session: Session | null;
  size: number;
  preview?: { uri: string; headers?: Record<string, string> } | { preset: string };
}) {
  const styles = useStyles();
  const colors = useMobileColors();
  const [failedUri, setFailedUri] = useState<string>();
  const external = profile?.avatarUrl;
  const assetId = profile?.preferences.avatar_asset_id;
  const source = preview ? ("uri" in preview ? preview : undefined) : external && /^https?:\/\//.test(external)
    ? { uri: external }
    : session && assetId ? assetImageSource(session, assetId) : undefined;
  const name = profile?.user.display_name || session?.name || "";
  const avatar = preview && "preset" in preview ? preview.preset : profile?.preferences.avatar;
  const glyph = (avatar && Object.hasOwn(avatars, avatar) ? avatars[avatar] : undefined)
    ?? Array.from(name)[0];
  return (
    <View accessible={false} style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
      {source?.uri && source.uri !== failedUri ? (
        <Image
          source={source}
          cachePolicy="none"
          style={StyleSheet.absoluteFill}
          recyclingKey={source.uri}
          contentFit="cover"
          onError={() => setFailedUri(source.uri)}
        />
      ) : glyph ? (
        <Text style={[styles.glyph, { fontSize: size * 0.46 }]}>{glyph}</Text>
      ) : <UserRound size={size * 0.52} color={colors.accent} />}
    </View>
  );
}

const useStyles = createThemedStyles((colors) => ({
  avatar: { backgroundColor: colors.selected, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  glyph: { fontWeight: "700", color: colors.accent },
}));
