import { createContext, useContext } from "react";

// true once the page's fonts have loaded: the dashboard's clocks start then, so no number counts up in a fallback font
const ReadyContext = createContext(false);
export const ReadyProvider = ReadyContext.Provider;
export const useReady = () => useContext(ReadyContext);

/** the faces the page uses */
export const FONTS = ['300 1em "Inter"', '400 1em "Inter"', '500 1em "Inter"', '600 1em "Inter"'];
