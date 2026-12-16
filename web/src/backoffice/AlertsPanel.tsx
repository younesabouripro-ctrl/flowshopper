import { useCallback, useEffect, useState } from 'react';
import { useLive } from '../lib/live';
import { acknowledgeAlert, fetchAlerts } from './api';
import type { Alert, AlertList } from './types';

const SEVERITY = { critical: 'Critique', warning: 'À surveiller' } as const;
const hour = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/**
 * Alertes du back-office (bonus) : en tête de toutes les vues, mises à jour en direct (WebSocket « alert:changed »).
 * Une nouvelle alerte critique est annoncée tout de suite (role="alert") ; les autres changements poliment.
 * La gravité est écrite en toutes lettres, pas seulement par la couleur.
 */
export function AlertsPanel({ refresh }: { refresh: number }) {
  const [list, setList] = useState<AlertList | null>(null);
  const [urgent, setUrgent] = useState('');
  const [polite, setPolite] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    fetchAlerts()
      .then((l) => {
        setList(l);
        setError('');
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(load, [load, refresh]);
  useLive('alert:changed', (d) => {
    const title = String(d.title);
    if (d.change === 'new') {
      if (d.severity === 'critical') setUrgent(`Nouvelle alerte critique : ${title}.`);
      else setPolite(`Nouvelle alerte : ${title}.`);
    } else if (d.change === 'resolved') {
      setPolite(`Alerte réglée : ${title}.`);
    }
    load();
  });
  useLive('resync', load);

  async function acknowledge(a: Alert) {
    try {
      await acknowledgeAlert(a.id);
      setPolite(`Alerte marquée comme vue : ${a.title}.`);
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const open = list?.open ?? [];
  const unread = list?.unread ?? 0;
  return (
    <aside className={`bo-alerts${open.length ? ' bo-alerts-active' : ''}`} aria-labelledby="bo-alerts-title">
      <p role="alert" className="visually-hidden">
        {urgent}
      </p>
      <p role="status" className="visually-hidden">
        {polite}
      </p>
      <p id="bo-alerts-title" className="bo-alerts-head">
        <strong>Alertes</strong>
        {list && (
          <span>
            {open.length === 0
              ? 'aucune en cours'
              : `${open.length} en cours${unread > 0 ? `, dont ${unread} ${unread > 1 ? 'nouvelles' : 'nouvelle'}` : ''}`}
          </span>
        )}
      </p>
      {error && <p className="error">{error}</p>}
      {open.length > 0 && (
        <ul className="bo-alert-list">
          {open.map((a) => (
            <li key={a.id} className={`bo-alert bo-alert-${a.severity}${a.acknowledgedAt ? ' bo-alert-seen' : ''}`}>
              <div className="bo-alert-text">
                <span className="bo-alert-sev">{SEVERITY[a.severity]}</span>
                <strong className="bo-alert-title">{a.title}</strong>
                <span className="bo-alert-detail">{a.detail}</span>
                <span className="bo-alert-meta">
                  Depuis {hour(a.createdAt)}
                  {a.updatedAt !== a.createdAt && `, mise à jour à ${hour(a.updatedAt)}`}
                </span>
              </div>
              {a.acknowledgedAt ? (
                <span className="bo-alert-ack">
                  Vue par {a.acknowledgedBy} à {hour(a.acknowledgedAt)}
                </span>
              ) : (
                <button type="button" className="button-quiet" onClick={() => acknowledge(a)}>
                  Vu<span className="visually-hidden"> : {a.title}</span>
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {list && list.resolved.length > 0 && (
        <details className="bo-alerts-resolved">
          <summary>Réglées dans les dernières 24 h ({list.resolved.length})</summary>
          <ul>
            {list.resolved.map((a) => (
              <li key={a.id}>
                <strong>{a.title}</strong> : réglée à {hour(a.resolvedAt!)}. {a.detail}
              </li>
            ))}
          </ul>
        </details>
      )}
    </aside>
  );
}
