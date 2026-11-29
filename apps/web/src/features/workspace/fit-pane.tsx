import { createContext, useContext } from "react";

/**
 * Whether the shell shows a page without sideways scrolling (the compact layout): what
 * does not fit the pane's width cannot be reached by scrolling to it.
 */
export const FitPaneContext = createContext(false);

export const useFitPane = () => useContext(FitPaneContext);
