import { FLOW } from "./content";
import { CardTile } from "./CardTile";
import { DashboardCrop } from "./DashboardCrop";
import { Reveal } from "./Reveal";
import s from "./Flow.module.css";
import ui from "./ui.module.css";

// Built for focus, on glass tiles: the sidebar (its pill travels Overview → Deals → Contacts while the target fills) in a tall
// window, the top bar (the clock rolls, Focus mode switches on) and the active deals card beside it.
export function Flow() {
  const [side, ...rest] = FLOW.rows;
  return (
    <section className={ui.section}>
      <div className={ui.container}>
        <Reveal className={ui.head}>
          <span className={ui.eyebrow}>{FLOW.eyebrow}</span>
          <h2 className={ui.h2}>{FLOW.title}</h2>
        </Reveal>
        <div className={s.grid}>
          <Reveal className={`${ui.glass} ${s.tile} ${s.side}`}>
            <Visual row={side} />
            <Copy title={side.title} text={side.text} />
          </Reveal>
          <div className={s.stack}>
            {rest.map((row, i) => (
              <Reveal key={row.title} delay={120 + i * 120} className={`${ui.glass} ${s.tile}`}>
                <Visual row={row} />
                <Copy title={row.title} text={row.text} />
              </Reveal>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

type Row = (typeof FLOW.rows)[number];

/** a row's picture: a window onto part of the dashboard, or one of its cards */
function Visual({ row }: { row: Row }) {
  if (row.card) return <CardTile name={row.card} play={row.play} label={row.label} />;
  if (row.box) return <DashboardCrop box={row.box} play={row.play} label={row.label} />;
  return null;
}

function Copy({ title, text }: { title: string; text: string }) {
  return (
    <div className={s.copy}>
      <h3 className={s.title}>{title}</h3>
      <p className={s.text}>{text}</p>
    </div>
  );
}
