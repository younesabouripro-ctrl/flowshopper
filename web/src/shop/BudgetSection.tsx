import { type FormEvent, useEffect, useId, useState } from 'react';
import { fetchSavings, saveBudget } from '../lib/api';
import { useCart } from '../lib/cart';
import { formatBells, shortName } from '../lib/format';
import { trackFeature } from '../lib/tracking';
import type { Savings } from '../lib/types';

/** Phrase qui dit où en est le panier par rapport au budget (aussi dans le récapitulatif). */
export function budgetStatus(budget: number, total: number) {
  const rest = budget - total;
  if (rest > 0) return `Il vous reste ${formatBells(rest)} sur ${formatBells(budget)}.`;
  if (rest === 0) return `Budget de ${formatBells(budget)} atteint tout juste.`;
  return `Budget dépassé de ${formatBells(-rest)} (budget : ${formatBells(budget)}).`;
}

/**
 * Aide au budget (bonus Web) : le villageois fixe un budget ; au-delà, des produits équivalents moins chers
 * sont proposés avec leur raison. Rien ne change dans le panier sans un clic sur « Remplacer ».
 */
export function BudgetSection({ budget, onBudgetChange }: { budget: number | null; onBudgetChange(b: number | null): void }) {
  const { cart, replace } = useCart();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  const [savings, setSavings] = useState<Savings | null>(null);
  const hintId = useId();
  const inputId = useId();

  const total = cart?.totalBells ?? 0;
  const over = budget !== null && total > budget;
  const showSavings = over || asked;
  const cartKey = cart?.lines.map((l) => `${l.product.id}:${l.quantity}`).join(',') ?? '';

  // Propositions rechargées à chaque changement du panier, seulement quand elles sont affichées.
  useEffect(() => {
    if (!showSavings || !cartKey) return;
    const ctrl = new AbortController();
    fetchSavings(ctrl.signal)
      .then(setSavings)
      .catch(() => undefined);
    return () => ctrl.abort();
  }, [showSavings, cartKey, budget]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = Number(value.replace(/\s/g, ''));
    if (!Number.isInteger(n) || n < 50) {
      setError('Indiquez un nombre entier de clochettes, au moins 50.');
      return;
    }
    setBusy(true);
    try {
      const res = await saveBudget(n);
      onBudgetChange(res.budgetBells);
      trackFeature('budget_set');
      setEditing(false);
      setError('');
      setSaved(`Budget enregistré : ${formatBells(n)}. ${budgetStatus(n, total)}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function removeBudget() {
    setBusy(true);
    try {
      await saveBudget(null);
      onBudgetChange(null);
      setAsked(false);
      setSaved('Budget retiré.');
    } finally {
      setBusy(false);
    }
  }

  async function swap(s: Savings['suggestions'][number]) {
    setBusy(true);
    setError('');
    try {
      await replace(s.replaces.product.id, s.product.id, s.source === 'recommendation' ? 'recommendation' : 'cart');
      trackFeature('budget_replace');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const share = budget ? Math.min(total / budget, 1) : 0;
  return (
    <section className="budget" aria-labelledby="budget-title" id="budget">
      <h2 id="budget-title">Mon budget</h2>
      <p role="status" className="visually-hidden">
        {saved}
      </p>

      {budget !== null && !editing && (
        <>
          <div className={`budget-bar${over ? ' budget-over' : ''}`} aria-hidden="true">
            <span style={{ width: `${Math.round(share * 100)}%` }} />
          </div>
          <p className={`budget-status${over ? ' budget-status-over' : ''}`}>{budgetStatus(budget, total)}</p>
          <div className="budget-actions">
            <button
              type="button"
              className="button-quiet"
              onClick={() => {
                setValue(String(budget));
                setEditing(true);
              }}
            >
              Modifier le budget
            </button>
            <button type="button" className="link-button" disabled={busy} onClick={removeBudget}>
              Retirer le budget
            </button>
          </div>
        </>
      )}

      {budget === null && !editing && (
        <>
          <p className="budget-intro">
            Fixez un budget : vous verrez ce qu’il reste, et si vous le dépassez, des produits équivalents moins chers vous seront proposés.
          </p>
          <button
            type="button"
            className="button-quiet"
            onClick={() => {
              setValue('');
              setEditing(true);
            }}
          >
            Fixer un budget
          </button>
        </>
      )}

      {editing && (
        <form className="budget-form" onSubmit={submit} noValidate>
          <label htmlFor={inputId}>Budget pour mes courses, en clochettes</label>
          <input
            id={inputId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-describedby={hintId}
            aria-invalid={error ? true : undefined}
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
          />
          <p id={hintId} className="table-note">
            Au moins 50 clochettes. Il reste sur votre compte et n’est jamais envoyé au service de recommandation.
          </p>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <div className="budget-actions">
            <button type="submit" disabled={busy}>
              Enregistrer le budget
            </button>
            <button type="button" className="button-quiet" onClick={() => setEditing(false)}>
              Annuler
            </button>
          </div>
        </form>
      )}

      {!showSavings && !editing && cartKey && (
        <button type="button" className="link-button budget-find" onClick={() => setAsked(true)}>
          Trouver des produits moins chers
        </button>
      )}

      {showSavings && (
        <div className="budget-savings">
          <h3>{over ? 'Pour rester dans votre budget' : 'Produits équivalents moins chers'}</h3>
          {!editing && error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          {savings === null && <p>Recherche de produits moins chers…</p>}
          {savings && savings.suggestions.length === 0 && <p>Pas de produit équivalent moins cher pour ce panier.</p>}
          {savings && savings.suggestions.length > 0 && (
            <>
              <ul className="budget-list">
                {savings.suggestions.map((s) => {
                  const from = shortName(s.replaces.product.name, s.replaces.product.brand);
                  const to = shortName(s.product.name, s.product.brand);
                  return (
                    <li key={s.replaces.product.id} className="budget-item">
                      <div>
                        <p className="budget-swap">
                          <strong>{to}</strong> de {s.product.brand}, au lieu de {from} de {s.replaces.product.brand}
                          {s.quantity > 1 && <span className="budget-brand"> ({s.quantity} exemplaires)</span>}
                        </p>
                        <p className="budget-reason">
                          <strong>{formatBells(s.savingBells)} de moins.</strong> {s.reason}
                        </p>
                      </div>
                      <button type="button" disabled={busy} onClick={() => swap(s)}>
                        Remplacer
                        <span className="visually-hidden">
                          {' '}
                          {from} de {s.replaces.product.brand} par {to} de {s.product.brand}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {over && savings.fitsWithAll !== null && (
                <p className="table-note">
                  {savings.fitsWithAll
                    ? 'Avec ces remplacements, votre panier rentre dans votre budget.'
                    : 'Même avec ces remplacements, le panier dépasse encore votre budget : retirez ou réduisez un produit.'}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
