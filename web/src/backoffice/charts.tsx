import type { ReactNode } from 'react';

const number = new Intl.NumberFormat('fr-FR');
export const fmt = (n: number) => number.format(n);

/**
 * Graphiques du back-office : ils montrent une tendance d'un coup d'œil ; le tableau juste en dessous
 * donne les mêmes chiffres (lu par les lecteurs d'écran, qui ignorent le dessin). Pas de bibliothèque.
 */
export function BarChart({ caption, rows, unit = '' }: { caption: string; rows: { label: string; value: number }[]; unit?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure className="bo-chart" aria-hidden="true">
      <figcaption className="visually-hidden">{caption}</figcaption>
      <ul className="bo-bars">
        {rows.map((r) => (
          <li key={r.label}>
            <span className="bo-bar-label">{r.label}</span>
            <span className="bo-bar-track">
              <span className="bo-bar" style={{ width: `${(r.value / max) * 100}%` }} />
            </span>
            <span className="bo-bar-value">
              {fmt(r.value)}
              {unit}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

/** Histogramme sur 24 heures, deux séries côte à côte (reçus, envoyés). */
export function HourChart({ rows }: { rows: { hour: string; a: number; b: number }[] }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.a, r.b]));
  const w = 24 * 22;
  const h = 140;
  return (
    <figure className="bo-chart bo-hours" aria-hidden="true">
      <svg viewBox={`0 0 ${w} ${h}`} role="presentation" focusable="false" preserveAspectRatio="none">
        <line x1="0" y1={h} x2={w} y2={h} className="bo-axis" />
        {rows.map((r, i) => {
          const x = i * 22 + 3;
          const ha = (r.a / max) * (h - 6);
          const hb = (r.b / max) * (h - 6);
          return (
            <g key={r.hour}>
              <rect x={x} y={h - ha} width="7.5" height={ha} className="bo-col-a" />
              <rect x={x + 8.5} y={h - hb} width="7.5" height={hb} className="bo-col-b" />
            </g>
          );
        })}
      </svg>
      <div className="bo-ticks">
        {rows.map((r) => {
          const label = new Date(r.hour).getHours();
          return <span key={r.hour}>{label % 3 === 0 ? `${label}h` : ''}</span>;
        })}
      </div>
      <p className="bo-legend">
        <span className="bo-key bo-col-a" /> Reçus par le site <span className="bo-key bo-col-b" /> Reçus par le service
      </p>
    </figure>
  );
}

/** Tableau de données avec légende : l'équivalent lisible de chaque graphique. */
export function DataTable({
  caption,
  head,
  children,
  id,
  textColumns = 1,
}: {
  caption: string;
  head: string[];
  children: ReactNode;
  id?: string;
  /** Nombre de colonnes de texte en tête (alignées à gauche) ; les suivantes sont des nombres, alignés à droite. */
  textColumns?: number;
}) {
  return (
    <div className="table-scroll" role="region" aria-labelledby={id} tabIndex={0}>
      <table className="mydata-table bo-table">
        <caption id={id}>{caption}</caption>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={h} scope="col" className={i >= textColumns ? 'num' : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** Chiffres clés en tête de vue. */
export function Stats({ items }: { items: { label: string; value: string }[] }) {
  return (
    <dl className="mydata-facts bo-stats">
      {items.map((s) => (
        <div key={s.label}>
          <dt>{s.label}</dt>
          <dd>{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}
