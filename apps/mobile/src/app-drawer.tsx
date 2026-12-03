import { createContext, useContext } from "react";

/**
 * The account/session drawer lives at the root layout so its scrim covers the browse
 * rail too. Tab headers open it through this context instead of owning the drawer.
 */
export type AppDrawerControls = {
  open: () => void;
  hasBrowseRail: boolean;
  newChat: () => void;
  creatingChat: boolean;
};

export const AppDrawerContext = createContext<AppDrawerControls>({
  open: () => undefined,
  hasBrowseRail: false,
  newChat: () => undefined,
  creatingChat: false,
});

export function useAppDrawer(): AppDrawerControls {
  return useContext(AppDrawerContext);
}
