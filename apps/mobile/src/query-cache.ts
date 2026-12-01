import { useState } from "react";
import { QueryClient } from "@tanstack/react-query";
import * as FileSystem from "expo-file-system";

const maxAge = 24 * 60 * 60 * 1000;

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 2 * 60 * 1000,
      gcTime: maxAge,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export async function discardLegacyQueryCache() {
  if (!FileSystem.documentDirectory) return;
  await FileSystem.deleteAsync(
    `${FileSystem.documentDirectory}doca-query-cache.json`,
    { idempotent: true },
  ).catch(() => undefined);
}

export function usePull(refetch: () => Promise<unknown>) {
  const [refreshing, setRefreshing] = useState(false);
  return {
    refreshing,
    onRefresh: () => {
      setRefreshing(true);
      void refetch().finally(() => setRefreshing(false));
    },
  };
}
