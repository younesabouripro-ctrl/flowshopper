import { useState } from 'react';
import { ACTIONS } from '../lib/labels';
import { fetchFlow } from './api';
import { type ViewProps, useAdminData, useTitle } from './BackofficePage';
import { DataTable, HourChart, Stats, fmt } from './charts';
import { SimulatedToggle } from './SimulatedToggle';

const time = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const hour = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** Vue 3 : les événements envoyés au service, ceux refusés (contrat non respecté) et ceux en échec. */
export function FlowView({ refresh, onLoaded }: ViewProps) {
  useTitle('Flux de données');
  const [exclude, setExclude] = useState(true);
  const { data, error } = useAdminData((s) => fetchFlow(exclude, s), [exclude], refresh, onLoaded);
  const last24 = data?.hourly.reduce((sum, h) => sum + h.received, 0) ?? 0;

  return (
    <section aria-labelledby="bo-title">
      <div className="bo-head">
        <h1 id="bo-title">Flux de données</h1>
        <SimulatedToggle exclude={exclude} onChange={setExclude} />
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p aria-live="polite">Chargement…</p>}
      {data && (
        <>
          <Stats
            items={[
              { label: 'Reçus par le service', value: fmt(data.totals.sent) },
              { label: 'En attente d’envoi', value: fmt(data.totals.pending) },
              { label: 'Refusés par le site', value: fmt(data.totals.rejectedBySite) },
              { label: 'Refusés par le service', value: fmt(data.totals.rejectedByService) },
            ]}
          />
          {(data.waiting.preferences > 0 || data.waiting.erasures > 0) && (
            <p className="bo-note">
              Aussi en attente : {data.waiting.preferences} préférence(s) et {data.waiting.erasures} effacement(s) de compte à transmettre au
              service.
            </p>
          )}

          <section aria-labelledby="hours-title" className="bo-panel">
            <h2 id="hours-title">Dernières 24 heures</h2>
            <p className="bo-note">{fmt(last24)} événements reçus par le site sur les 24 dernières heures.</p>
            <HourChart rows={data.hourly.map((h) => ({ hour: h.hour, a: h.received, b: h.sent }))} />
            <details className="bo-details">
              <summary>Voir les 24 heures en tableau</summary>
              <DataTable id="hours-table" caption="Événements par heure" head={['Heure', 'Reçus par le site', 'Reçus par le service', 'Refusés par le service', 'Refusés par le site']}>
                {data.hourly.map((h) => (
                  <tr key={h.hour}>
                    <td>{hour.format(new Date(h.hour))}</td>
                    <td className="num">{fmt(h.received)}</td>
                    <td className="num">{fmt(h.sent)}</td>
                    <td className="num">{fmt(h.rejectedByService)}</td>
                    <td className="num">{fmt(h.rejectedBySite)}</td>
                  </tr>
                ))}
              </DataTable>
            </details>
          </section>

          <section aria-labelledby="types-title" className="bo-panel">
            <h2 id="types-title">Par type d’événement</h2>
            <DataTable id="flow-types" caption="Événements par type et par statut" head={['Type', 'Reçus par le site', 'Reçus par le service', 'En attente', 'Refusés par le service']}>
              {data.byType.map((t) => (
                <tr key={t.type}>
                  <td>{ACTIONS[t.type] ?? t.type}</td>
                  <td className="num">{fmt(t.received)}</td>
                  <td className="num">{fmt(t.sent)}</td>
                  <td className="num">{fmt(t.pending)}</td>
                  <td className="num">{fmt(t.rejectedByService)}</td>
                </tr>
              ))}
            </DataTable>
          </section>

          <div className="bo-grid">
            <section aria-labelledby="site-rej-title" className="bo-panel">
              <h2 id="site-rej-title">Refusés par le site</h2>
              <p className="bo-note">Ne respectent pas le contrat (CONTRACT.md §4), ou sans le consentement nécessaire.</p>
              {data.siteRejections.length === 0 ? (
                <p>Aucun refus.</p>
              ) : (
                <DataTable id="site-rej" caption="Les 10 derniers refus du site" head={['Date', 'Type', 'Raison']} textColumns={3}>
                  {data.siteRejections.map((r, i) => (
                    <tr key={i}>
                      <td>{time.format(new Date(r.at))}</td>
                      <td>{r.type ? (ACTIONS[r.type] ?? r.type) : '—'}</td>
                      <td>{r.reason}</td>
                    </tr>
                  ))}
                </DataTable>
              )}
            </section>
            <section aria-labelledby="svc-rej-title" className="bo-panel">
              <h2 id="svc-rej-title">Refusés par le service</h2>
              <p className="bo-note">Envoyés, mais refusés par le service de recommandation, avec sa raison.</p>
              {data.serviceRejections.length === 0 ? (
                <p>Aucun refus.</p>
              ) : (
                <DataTable id="svc-rej" caption="Les 10 derniers refus du service" head={['Date', 'Type', 'Raison']} textColumns={3}>
                  {data.serviceRejections.map((r, i) => (
                    <tr key={i}>
                      <td>{time.format(new Date(r.at))}</td>
                      <td>{ACTIONS[r.type] ?? r.type}</td>
                      <td>{r.reason}</td>
                    </tr>
                  ))}
                </DataTable>
              )}
            </section>
          </div>
        </>
      )}
    </section>
  );
}
