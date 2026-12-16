import { useState } from 'react';
import { RECO_TITLES } from '../components/RecommendationBlock';
import { CART_SOURCES, FEATURES } from '../lib/labels';
import type { RecoFeature } from '../lib/types';
import { fetchRecoUsage } from './api';
import { type ViewProps, useAdminData, useTitle } from './BackofficePage';
import { BarChart, DataTable, Stats, fmt } from './charts';
import { SimulatedToggle } from './SimulatedToggle';

const shortDate = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const pct = (n: number | null) => (n === null ? '—' : `${n.toLocaleString('fr-FR')} %`);

/** Vue 4 : suggestions affichées, cliquées, écartées, ajoutées ; fonctionnalités utilisées, découvertes, jamais utilisées. */
export function RecoView({ refresh, onLoaded }: ViewProps) {
  useTitle('Recommandations et usage');
  const [exclude, setExclude] = useState(true);
  const { data, error } = useAdminData((s) => fetchRecoUsage(exclude, s), [exclude], refresh, onLoaded);
  const title = (f: string) => RECO_TITLES[f as RecoFeature] ?? f;

  return (
    <section aria-labelledby="bo-title">
      <div className="bo-head">
        <h1 id="bo-title">Recommandations et usage</h1>
        <SimulatedToggle exclude={exclude} onChange={setExclude} />
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p aria-live="polite">Chargement…</p>}
      {data && (
        <>
          <Stats
            items={[
              { label: 'Sessions', value: fmt(data.sessions) },
              { label: 'Suggestions affichées', value: fmt(data.features.reduce((s, f) => s + f.shown, 0)) },
              { label: 'Suggestions cliquées', value: fmt(data.features.reduce((s, f) => s + f.clicked, 0)) },
              { label: 'Sessions simulées', value: exclude ? `${fmt(data.simulatedSessions)}, exclues` : fmt(data.simulatedSessions) },
            ]}
          />
          <section aria-labelledby="ctr-title" className="bo-panel">
            <h2 id="ctr-title">Taux de clic par fonctionnalité</h2>
            <p className="bo-note">Suggestions cliquées ÷ suggestions affichées. Un fort taux d’écart (« Pas intéressé ») signale des suggestions à revoir.</p>
            <BarChart
              caption="Taux de clic par fonctionnalité"
              unit=" %"
              rows={data.features.filter((f) => f.clickRate !== null).map((f) => ({ label: title(f.feature), value: f.clickRate ?? 0 }))}
            />
            <DataTable id="ctr-table" caption="Suggestions par fonctionnalité" head={['Fonctionnalité', 'Blocs', 'Affichées', 'Cliquées', 'Écartées', 'Taux de clic']}>
              {data.features.map((f) => (
                <tr key={f.feature}>
                  <td>{title(f.feature)}</td>
                  <td className="num">{fmt(f.blocks)}</td>
                  <td className="num">{fmt(f.shown)}</td>
                  <td className="num">{fmt(f.clicked)}</td>
                  <td className="num">{fmt(f.dismissed)}</td>
                  <td className="num">{pct(f.clickRate)}</td>
                </tr>
              ))}
            </DataTable>
          </section>

          <section aria-labelledby="adds-title" className="bo-panel">
            <h2 id="adds-title">D’où viennent les ajouts au panier</h2>
            {data.adds.length === 0 ? (
              <p>Aucun ajout enregistré.</p>
            ) : (
              <DataTable id="adds-table" caption="Ajouts au panier par source" head={['Source', 'Ajouts', 'Articles']}>
                {data.adds.map((a) => (
                  <tr key={a.source}>
                    <td>{CART_SOURCES[a.source] ?? a.source}</td>
                    <td className="num">{fmt(a.adds)}</td>
                    <td className="num">{fmt(a.units)}</td>
                  </tr>
                ))}
              </DataTable>
            )}
          </section>
          <section aria-labelledby="usage-title" className="bo-panel">
            <h2 id="usage-title">Fonctionnalités utilisées</h2>
            <p className="bo-note">Seulement pour les visiteurs qui acceptent les statistiques d’usage.</p>
            <DataTable id="usage-table" caption="Utilisation de chaque fonctionnalité" head={['Fonctionnalité', 'Utilisations', 'Sessions', 'Villageois', 'Découverte']}>
              {data.usage.map((u) => (
                <tr key={u.name}>
                  <td>{FEATURES[u.name] ?? u.name}</td>
                  <td className="num">{u.uses === 0 ? 'Jamais utilisée' : fmt(u.uses)}</td>
                  <td className="num">{fmt(u.sessions)}</td>
                  <td className="num">{fmt(u.villagers)}</td>
                  <td className="num">{u.firstUse ? shortDate.format(new Date(u.firstUse)) : '—'}</td>
                </tr>
              ))}
            </DataTable>
          </section>
        </>
      )}
    </section>
  );
}
