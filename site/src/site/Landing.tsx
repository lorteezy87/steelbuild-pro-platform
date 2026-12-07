import { useEffect, useState } from "react";
import { AiSpotlight } from "./AiSpotlight";
import { Features } from "./Features";
import { FinalCta } from "./FinalCta";
import { Flow } from "./Flow";
import { Footer } from "./Footer";
import { Hero } from "./Hero";
import { Logos } from "./Logos";
import { Nav } from "./Nav";
import { Pricing } from "./Pricing";
import { Quotes } from "./Quotes";
import { FONTS, ReadyProvider } from "./ready";
import { Stats } from "./Stats";

// The page, top to bottom. The dashboard's clocks start once the fonts are in.
export function Landing() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      FONTS.map((font) =>
        document.fonts.load(font).catch((error: unknown) => console.warn("font failed to load", font, error)),
      ),
    ).then(() => {
      if (!cancelled) setReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <ReadyProvider value={ready}>
      <Nav />
      <main>
        <Hero />
        <Logos />
        <Features />
        <AiSpotlight />
        <Flow />
        <Stats />
        <Quotes />
        <Pricing />
        <FinalCta />
      </main>
      <Footer />
    </ReadyProvider>
  );
}
