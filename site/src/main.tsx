import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
// Inter, served from this site (the platform's pages load fonts from their own origin only)
import "@fontsource/inter/300.css";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
// the tokens and the reset load before any component's styles
import "./styles/tokens.css";
import "./styles/global.css";
import { Landing } from "./site/Landing";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Landing />
  </StrictMode>,
);
