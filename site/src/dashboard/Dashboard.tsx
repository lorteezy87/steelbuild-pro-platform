import { Channels } from "./Channels";
import { Deals } from "./Deals";
import styles from "./Dashboard.module.css";
import { Insights } from "./Insights";
import { Kpis } from "./Kpis";
import { Revenue } from "./Revenue";
import { Sidebar } from "./Sidebar";
import { TopBar } from "./TopBar";
import { WinRate } from "./WinRate";

// One copy of the dashboard's 1920 × 1080 layout, back to front: the device frame with its top bar, then the screen
// with three soft light streaks, the sidebar and six cards in two rows. The camera films two copies (sharp and blurred); each
// animates itself from the shared clock.
export function Dashboard({ ready }: { ready: boolean }) {
  return (
    <>
      <TopBar ready={ready} />
      <div className={styles.screen}>
        <div className={`${styles.glow} ${styles.warm}`} />
        <div className={`${styles.glow} ${styles.cool}`} />
        <div className={`${styles.glow} ${styles.white}`} />
        <Sidebar ready={ready} />
        <WinRate ready={ready} />
        <Kpis ready={ready} />
        <Revenue ready={ready} />
        <Insights ready={ready} />
        <Deals />
        <Channels ready={ready} />
      </div>
    </>
  );
}
