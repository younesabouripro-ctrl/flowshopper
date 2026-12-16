import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { RECO_TITLES } from '../components/RecommendationBlock';
import { ApiError, eraseMyAccount, fetchMyData } from '../lib/api';
import { useAuth } from '../lib/auth';
import { allergenLabel, categoryLabel, dietLabel, formatDate, plural } from '../lib/format';
import { ACTIONS, FEATURES } from '../lib/labels';
import type { MyData, MyDataEvent, RecoFeature } from '../lib/types';

const SHARING: Record<MyDataEvent['sharing'], string> = {
  sent: 'Oui',
  pending: 'Pas encore',
  refused: 'Refusé par le service',
  site: 'Non, reste chez nous',
};

const dateTime = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function detailOf(e: MyDataEvent): string {
  if (e.productName) return e.productName;
  if (e.type === 'search_performed' && e.detail) return `« ${e.detail} »`;
  if (e.type === 'feature_used' && e.detail) return FEATURES[e.detail] ?? e.detail;
  if (e.type.startsWith('recommendation_') && e.detail) return RECO_TITLES[e.detail as RecoFeature] ?? e.detail;
  return '—';
}

const list = (values: string[], label: (v: string) => string) => (values.length ? values.map(label).join(', ') : 'aucun');

/** « Mes données » : tout ce que la boutique garde sur le villageois, et l'effacement de son compte. */
export function MyDataPage() {
  const { account, forget } = useAuth();
  const [data, setData] = useState<MyData | null>(null);
  const [error, setError] = useState('');
  const [erased, setErased] = useState<{ serviceDone: boolean; ordersKept: number } | null>(null);
  const erasedTitle = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = 'Mes données · Flowshopper';
  }, []);

  useEffect(() => {
    if (account?.role !== 'villager') return;
    const ctrl = new AbortController();
    fetchMyData(ctrl.signal)
      .then(setData)
      .catch((err) => {
        if (!ctrl.signal.aborted) setError(err instanceof Error ? err.message : 'Chargement impossible.');
      });
    return () => ctrl.abort();
  }, [account]);

  useEffect(() => {
    if (erased) erasedTitle.current?.focus();
  }, [erased]);

  if (erased) {
    return (
      <div className="profile-page">
        <h1 ref={erasedTitle} tabIndex={-1}>
          Votre compte est effacé
        </h1>
        <p className="profile-intro">
          Votre identifiant, vos préférences, vos choix, votre panier et tout ce que vous avez consulté sont supprimés.
          {erased.ordersKept > 0 &&
            ` Vos ${plural(erased.ordersKept, 'commande est gardée', 'commandes sont gardées')} pour la comptabilité, sans aucun lien avec vous.`}{' '}
          {erased.serviceDone
            ? 'Notre service de recommandation a aussi effacé vos données.'
            : 'Notre service de recommandation ne répond pas pour l’instant : il sera prévenu automatiquement dès qu’il répondra.'}
        </p>
        <Link to="/" className="button-link inline">
          Retour à la boutique
        </Link>
      </div>
    );
  }

  if (account === undefined) return <p aria-live="polite">Chargement…</p>;
  if (!account || account.role !== 'villager') {
    return (
      <div className="empty-state">
        <h1>Mes données</h1>
        <p>{account ? 'Cette page est réservée aux villageois.' : 'Connectez-vous pour voir vos données.'}</p>
        {!account && (
          <Link to="/connexion" className="button-link inline">
            Se connecter
          </Link>
        )}
      </div>
    );
  }

  return (
    <div className="profile-page mydata-page">
      <h1>Mes données</h1>
      <p className="profile-intro">Tout ce que Flowshopper garde sur vous, et la possibilité de tout effacer.</p>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p aria-live="polite">Chargement…</p>}
      {data && (
        <>
          <section aria-labelledby="compte-titre" className="privacy-section">
            <h2 id="compte-titre">Votre compte</h2>
            <dl className="mydata-facts">
              <div>
                <dt>Identifiant</dt>
                <dd>{data.account.id}</dd>
              </div>
              {data.account.createdAt && (
                <div>
                  <dt>Créé le</dt>
                  <dd>{formatDate(data.account.createdAt.slice(0, 10))}</dd>
                </div>
              )}
              <div>
                <dt>Panier</dt>
                <dd>{plural(data.cartItems, 'produit', 'produits')}</dd>
              </div>
              <div>
                <dt>Commandes</dt>
                <dd>
                  <Link to="/mes-commandes">{plural(data.orders, 'commande', 'commandes')}</Link>
                </dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="choix-titre" className="privacy-section">
            <h2 id="choix-titre">Vos choix et vos préférences</h2>
            <p>
              {data.consents
                ? `Suggestions personnalisées ${data.consents.personalization ? 'acceptées' : 'refusées'}, statistiques d’usage ${data.consents.analytics ? 'acceptées' : 'refusées'}. `
                : 'Vous n’avez encore rien choisi : rien n’est enregistré. '}
              <Link to="/confidentialite">Modifier mes choix</Link>
            </p>
            <p>
              Régime : {list(data.preferences.diets, dietLabel)}. Allergies : {list(data.preferences.allergens, allergenLabel)}. Rayons
              préférés : {list(data.preferences.favoriteCategories, categoryLabel)}. <Link to="/mon-profil">Modifier mes préférences</Link>
            </p>
          </section>

          <section aria-labelledby="enregistre-titre" className="privacy-section">
            <h2 id="enregistre-titre">Ce que nous avons enregistré</h2>
            {data.events.total === 0 ? (
              <p>Rien n’est enregistré sur votre navigation.</p>
            ) : (
              <>
                <p>
                  {plural(data.events.total, 'action enregistrée', 'actions enregistrées')} :{' '}
                  {data.events.sentToService} partagée{data.events.sentToService > 1 ? 's' : ''} avec notre service de
                  recommandation, {data.events.pending} en attente d’envoi, {data.events.siteOnly} statistique
                  {data.events.siteOnly > 1 ? 's' : ''} gardée{data.events.siteOnly > 1 ? 's' : ''} chez nous.
                </p>
                <div className="table-scroll" role="region" aria-labelledby="actions-legende" tabIndex={0}>
                  <table className="mydata-table">
                    <caption id="actions-legende">
                      {data.events.total > data.events.limit ? `Vos ${data.events.limit} dernières actions` : 'Vos actions'}, la plus récente en
                      premier
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Date</th>
                        <th scope="col">Action</th>
                        <th scope="col">Détail</th>
                        <th scope="col">Partagée avec le service</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.events.latest.map((e, i) => (
                        <tr key={i}>
                          <td>{dateTime.format(new Date(e.occurredAt))}</td>
                          <td>{ACTIONS[e.type] ?? e.type}</td>
                          <td>{detailOf(e)}</td>
                          <td>{SHARING[e.sharing]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          <EraseAccount
            id={data.account.id}
            ordersCount={data.orders}
            onErased={(r) => {
              setErased(r);
              forget();
            }}
          />
        </>
      )}
    </div>
  );
}

function EraseAccount({
  id,
  ordersCount,
  onErased,
}: {
  id: string;
  ordersCount: number;
  onErased(result: { serviceDone: boolean; ordersKept: number }): void;
}) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await eraseMyAccount(confirm);
      // Le choix gardé dans le navigateur reste : il appartient à cet appareil, pas au compte effacé.
      onErased({ serviceDone: res.serviceDone, ordersKept: res.ordersKept });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Effacement impossible, réessayez.');
      setBusy(false);
    }
  }

  function cancel() {
    setOpen(false);
    setConfirm('');
    setError('');
    setTimeout(() => opener.current?.focus(), 0);
  }

  return (
    <section aria-labelledby="effacer-titre" className="privacy-section erase-section">
      <h2 id="effacer-titre">Effacer mon compte</h2>
      <ul className="erase-list">
        <li>Supprimés : votre identifiant, votre code, vos préférences, vos choix, votre panier et toutes vos actions enregistrées.</li>
        <li>Notre service de recommandation est prévenu et efface aussi ce qu’il sait de vous.</li>
        {ordersCount > 0 && <li>Vos commandes sont gardées pour la comptabilité, mais plus rien ne les relie à vous.</li>}
        <li>C’est définitif : vous ne pourrez plus vous connecter avec {id}.</li>
      </ul>
      {!open ? (
        <button type="button" ref={opener} className="button-danger" onClick={() => setOpen(true)}>
          Effacer mon compte…
        </button>
      ) : (
        <form className="erase-form" onSubmit={submit}>
          <label htmlFor="erase-confirm">Pour confirmer, tapez votre identifiant ({id})</label>
          <input
            id="erase-confirm"
            ref={input}
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'erase-error' : undefined}
          />
          {error && (
            <p id="erase-error" role="alert" className="consent-error">
              {error}
            </p>
          )}
          <div className="erase-actions">
            <button type="submit" className="button-danger" disabled={busy || confirm.trim() === ''}>
              Effacer définitivement
            </button>
            <button type="button" className="button-quiet" onClick={cancel} disabled={busy}>
              Annuler
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
