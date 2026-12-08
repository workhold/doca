import { createContext, useContext } from "react";
import { StyleSheet } from "react-native";
import { editorColorMode, type Appearance } from "../../../packages/core/src/shared/appearance";

export const lightColors = {
  bg: "#f7f8fa",
  ink: "#1f2329",
  muted: "#8f959e",
  secondary: "#646a73",
  line: "#dee0e3",
  lineSoft: "#eff0f1",
  card: "#ffffff",
  accent: "#3370ff",
  action: "#3370ff",
  accentPressed: "#245bdb",
  selected: "#e1eaff",
  danger: "#f54a45",
  onAccent: "#ffffff",
  assistant: "#7859b8",
  assistantInk: "#5f429a",
  assistantSoft: "#f4f0ff",
  assistantLine: "#ddd3f3",
  userBubble: "#eaf3ff",
  raised: "#f5f6f7",
  success: "#23744e",
  successSurface: "#e8f5ec",
  warning: "#8f6400",
  warningSurface: "#fff9e8",
  dangerSurface: "#fff2f1",
};

const darkColors: typeof lightColors = {
  bg: "#121314",
  ink: "#f0f1f3",
  muted: "#a3aab7",
  secondary: "#c2c7d1",
  line: "#3b4048",
  lineSoft: "#30343b",
  card: "#1b1d20",
  accent: "#9db3ff",
  action: "#425ec6",
  accentPressed: "#425ec6",
  selected: "#263653",
  danger: "#ff9a99",
  onAccent: "#ffffff",
  assistant: "#c2a8ff",
  assistantInk: "#d1bcff",
  assistantSoft: "#282137",
  assistantLine: "#4b3c68",
  userBubble: "#23334b",
  raised: "#22252a",
  success: "#7bd3a5",
  successSurface: "#203d32",
  warning: "#f7c47a",
  warningSurface: "#453723",
  dangerSurface: "#44292d",
};

export const MobileAppearanceContext = createContext<Appearance>("light");

export function useMobileAppearance() {
  return useContext(MobileAppearanceContext);
}

// Give the local WebView shell the account appearance while it redeems its ticket.
export function useWebViewAppearance() {
  return useMobileAppearance() === "dark"
    ? 'if (document.documentElement) document.documentElement.dataset.theme = "dark";true;'
    : undefined;
}

export function useMobileColors() {
  return editorColorMode(useMobileAppearance()) === "dark" ? darkColors : lightColors;
}

type ColorToken = keyof typeof lightColors;
type ViewColor = (light: string, dark: ColorToken) => string;

export function createThemedStyles<T extends StyleSheet.NamedStyles<T>>(
  make: (colors: typeof lightColors, viewColor: ViewColor) => T,
) {
  const light = StyleSheet.create(make(lightColors, (original) => original));
  const dark = StyleSheet.create(make(darkColors, (_original, token) => darkColors[token]));
  return function useStyles() {
    return editorColorMode(useMobileAppearance()) === "dark" ? dark : light;
  };
}
