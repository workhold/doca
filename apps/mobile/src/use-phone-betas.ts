import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as SecureStore from "expo-secure-store";
import { useAccountProfile } from "./account-avatar";
import { useAuth } from "./auth";
import { phonePreferences, type PhoneBetas } from "./phone-preferences";

const off: PhoneBetas = { editor: false, ai: false };
const device = {
  getItemAsync: SecureStore.getItemAsync,
  setItemAsync: (key: string, value: string) =>
    SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  deleteItemAsync: SecureStore.deleteItemAsync,
};

export function usePhoneBetas() {
  const profile = useAccountProfile();
  const { session } = useAuth();
  const client = useQueryClient();
  const userId = profile.data?.user.id;
  const key = ["phone-betas", session?.origin, userId];
  const preferences = session && userId ? phonePreferences(device, session.origin, userId) : null;
  const query = useQuery({
    queryKey: key,
    enabled: !!preferences,
    queryFn: () => preferences!.read(),
    staleTime: Infinity,
    retry: false,
  });
  const update = useMutation({
    mutationFn: async ({ name, value }: { name: keyof PhoneBetas; value: boolean }) => {
      await preferences!.set(name, value);
      client.setQueryData<PhoneBetas>(key, current => current && { ...current, [name]: value });
    },
  });
  return {
    flags: query.data ?? off,
    loading: profile.isLoading || query.isLoading,
    disabled: !query.data || update.isPending,
    failed: query.isError || update.isError,
    set: update.mutate,
  };
}
