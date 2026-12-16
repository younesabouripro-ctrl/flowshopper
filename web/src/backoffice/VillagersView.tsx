import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { allergenLabel, categoryLabel, dietLabel, formatBells, formatDate } from '../lib/format';
import { ACTIONS } from '../lib/labels';
import { fetchVillager, fetchVillagers } from './api';
import { type ViewProps, useAdminData, useTitle } from './BackofficePage';
import { DataTable, Stats, fmt } from './charts';

const STATUS: Record<string, string> = { sent: 'Reçu', pending: 'En attente', refused: 'Refusé', site: 'Reste sur le site' };
const dateTime = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const list = (values: string[], label: (v: string) => string) => (values.length ? values.map(label).join(', ') : 'aucun');

/** Vue 2 (liste) : les villageois, sous pseudonyme, les plus actifs d'abord. */
export function VillagersView({ refresh, onLoaded }: ViewProps) {
  useTitle('Données d’un villageois');
  const [draft, setDraft] = useState('');
  const [q, setQ] = useState('');
  const { data, error } = useAdminData((s) => fetchVillagers(q, s), [q], refresh, onLoaded);

  function search(e: FormEvent) {
    e.preventDefault();
    setQ(draft.trim());
  }

  return (
    <section aria-labelledby="bo-title">
      <div className="bo-head">
        <h1 id="bo-title">Données d’un villageois</h1>
      </div>
      <p className="bo-note">
        Ce que le service de recommandation reçoit sur un villageois. Les villageois apparaissent sous un pseudonyme : leur
        identifiant n’est jamais affiché ici.
      </p>
      <form className="bo-search" role="search" onSubmit={search}>
        <label htmlFor="bo-pseudo">Pseudonyme</label>
        <input id="bo-pseudo" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="ex. 7f3a2c1b" autoComplete="off" />
        <button type="submit">Chercher</button>
      </form>
      {error && <p role="alert">{error}</p>}
      {data && (
        <DataTable
          id="villagers-table"
          caption={q ? `${data.total} villageois dont le pseudonyme commence par « ${q} »` : `Les 50 villageois les plus actifs, sur ${fmt(data.total)}`}
          head={['Pseudonyme', 'Commandes', 'Événements', 'Dernière activité']}
        >
          {data.items.map((v) => (
            <tr key={v.pseudonym}>
              <td>
                <Link to={`/equipe/villageois/${v.pseudonym}`}>Villageois {v.pseudonym}</Link>
              </td>
              <td className="num">{fmt(v.orders)}</td>
              <td className="num">{fmt(v.events)}</td>
              <td className="num">{v.lastActivity ? formatDate(v.lastActivity) : '—'}</td>
            </tr>
          ))}
        </DataTable>
      )}
    </section>
  );
}

/** Vue 2 (détail) : achats, événements tels que reçus par le service, préférences déclarées, consentements. */
export function VillagerDetailView({ refresh, onLoaded }: ViewProps) {
  const { pseudonym = '' } = useParams();
  useTitle(`Villageois ${pseudonym}`);
  const { data, error } = useAdminData((s) => fetchVillager(pseudonym, s), [pseudonym], refresh, onLoaded);

  return (
    <section aria-labelledby="bo-title">
      <p className="bo-back">
        <Link to="/equipe/villageois">Tous les villageois</Link>
      </p>
      <div className="bo-head">
        <h1 id="bo-title">Villageois {pseudonym}</h1>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p aria-live="polite">Chargement…</p>}
      {data && (
        <>
          <Stats
            items={[
              { label: 'Compte sur le site', value: data.account.onSite ? `depuis le ${formatDate(data.account.since!.slice(0, 10))}` : 'jamais connecté' },
              { label: 'Commandes', value: fmt(data.orders.count) },
              { label: 'Événements', value: fmt(data.events.total) },
              {
                label: 'Consentements',
                value: data.consents
                  ? `perso. ${data.consents.personalization ? 'oui' : 'non'}, stats ${data.consents.analytics ? 'oui' : 'non'}`
                  : 'pas encore choisi',
              },
            ]}
          />

          <div className="bo-grid">
            <section aria-labelledby="buy-title" className="bo-panel">
              <h2 id="buy-title">Achats</h2>
              {data.orders.count === 0 ? (
                <p>Aucune commande.</p>
              ) : (
                <>
                  <DataTable id="top-table" caption="Produits les plus achetés" head={['Produit', 'Commandes', 'Articles']}>
                    {data.orders.topProducts.map((p) => (
                      <tr key={p.id}>
                        <td>{p.name}</td>
                        <td className="num">{fmt(p.orders)}</td>
                        <td className="num">{fmt(p.units)}</td>
                      </tr>
                    ))}
                  </DataTable>
                  <DataTable id="orders-table" caption="Dernières commandes" head={['Date', 'Produits', 'Montant']}>
                    {data.orders.latest.map((o) => (
                      <tr key={o.id}>
                        <td>{formatDate(o.date)}</td>
                        <td className="num">{fmt(o.products)}</td>
                        <td className="num">{formatBells(o.amount)}</td>
                      </tr>
                    ))}
                  </DataTable>
                </>
              )}
            </section>

            <section aria-labelledby="prefs-title" className="bo-panel">
              <h2 id="prefs-title">Préférences déclarées</h2>
              {data.preferences ? (
                <>
                  <p>
                    Régime : {list(data.preferences.diets, dietLabel)}. Allergies : {list(data.preferences.allergens, allergenLabel)}. Rayons
                    préférés : {list(data.preferences.favoriteCategories, categoryLabel)}.
                  </p>
                  <p className="bo-note">
                    {data.preferences.pendingForService
                      ? 'Modifiées sur le site, pas encore reçues par le service.'
                      : 'Le service a la dernière version.'}
                  </p>
                </>
              ) : (
                <p>Aucune préférence.</p>
              )}
              <h2 id="sent-title">Événements par type</h2>
              <DataTable id="types-table" caption="Événements de ce villageois, par type et par statut d’envoi" head={['Type', 'Reçus', 'En attente', 'Refusés', 'Sur le site']}>
                {data.events.byType.map((t) => (
                  <tr key={t.type}>
                    <td>{ACTIONS[t.type] ?? t.type}</td>
                    <td className="num">{fmt(t.sent)}</td>
                    <td className="num">{fmt(t.pending)}</td>
                    <td className="num">{fmt(t.refused)}</td>
                    <td className="num">{fmt(t.site)}</td>
                  </tr>
                ))}
              </DataTable>
            </section>
          </div>

          <section aria-labelledby="latest-title" className="bo-panel">
            <h2 id="latest-title">Derniers événements, tels que le service les reçoit</h2>
            {data.events.latest.length === 0 ? (
              <p>Aucun événement.</p>
            ) : (
              <DataTable id="latest-table" caption="Les 20 derniers événements (champs du contrat)" head={['Date', 'Type', 'Contenu', 'Statut']} textColumns={4}>
                {data.events.latest.map((e, i) => {
                  const { type, status, reason, occurred_at, session_id: _s, user_id: _u, ...rest } = e;
                  return (
                    <tr key={i}>
                      <td>{dateTime.format(new Date(String(occurred_at)))}</td>
                      <td>{ACTIONS[type] ?? type}</td>
                      <td>
                        <code className="bo-code">{JSON.stringify(rest)}</code>
                      </td>
                      <td>{reason ? `Refusé : ${reason}` : STATUS[status]}</td>
                    </tr>
                  );
                })}
              </DataTable>
            )}
          </section>
        </>
      )}
    </section>
  );
}
