import { type FormEvent, useCallback, useEffect, useId, useRef, useState } from 'react';
import { fetchSharedCart, joinSharedCart, leaveSharedCart, openSharedCart } from '../lib/api';
import { useCart } from '../lib/cart';
import { useAuth } from '../lib/auth';
import { useLive } from '../lib/live';
import type { SharedCart } from '../lib/types';

const list = (ids: string[]) => (ids.length <= 1 ? ids.join('') : `${ids.slice(0, -1).join(', ')} et ${ids[ids.length - 1]}`);

/**
 * Panier partagé (bonus Web) : partager son panier avec un code, rejoindre celui d'un autre villageois, quitter.
 * Les changements des autres membres arrivent en direct (WebSocket « cart:updated ») et sont annoncés poliment.
 */
export function SharedCartPanel({ onChange }: { onChange(shared: SharedCart | null): void }) {
  const { account } = useAuth();
  const { reload } = useCart();
  const [shared, setShared] = useState<SharedCart | null | undefined>(undefined);
  const [joining, setJoining] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const inputId = useId();
  const hintId = useId();
  const previous = useRef<SharedCart | null>(null);

  const apply = useCallback(
    (next: SharedCart | null) => {
      setShared(next);
      onChange(next);
      previous.current = next;
    },
    [onChange],
  );

  useEffect(() => {
    const ctrl = new AbortController();
    fetchSharedCart(ctrl.signal)
      .then((r) => apply(r.shared))
      .catch(() => apply(null));
    return () => ctrl.abort();
  }, [apply]);

  // Quelqu'un rejoint ou quitte le partage, ou le créateur l'arrête.
  useLive('cart:updated', (d) => {
    if (d.change !== 'members' && d.change !== 'closed') return;
    const before = previous.current;
    fetchSharedCart()
      .then(({ shared: next }) => {
        apply(next);
        if (d.by === account?.id || !before || !next) return;
        const joined = next.members.filter((m) => !before.members.includes(m));
        const left = before.members.filter((m) => !next.members.includes(m));
        if (joined.length) setStatus(`${list(joined)} a rejoint le panier partagé.`);
        else if (left.length) setStatus(`${list(left)} a quitté le panier partagé.`);
      })
      .catch(() => undefined);
  });

  async function act(action: () => Promise<SharedCart | null>, message: (s: SharedCart | null) => string) {
    setBusy(true);
    setError('');
    try {
      const next = await action();
      apply(next);
      setJoining(false);
      setCode('');
      setStatus(message(next));
      await reload().catch(() => undefined);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function join(e: FormEvent) {
    e.preventDefault();
    if (code.replace(/\s|-/g, '').length !== 6) {
      setError('Le code fait 6 caractères (lettres et chiffres).');
      return;
    }
    void act(
      () => joinSharedCart(code).then((r) => r.shared),
      (s) => `Vous avez rejoint le panier partagé de ${s?.owner}.`,
    );
  }

  if (shared === undefined) return null;
  return (
    <section className={`shared${shared ? ' shared-active' : ''}`} aria-labelledby="shared-title">
      <h2 id="shared-title">Panier partagé</h2>
      <p role="status" className="visually-hidden">
        {status}
      </p>

      {shared === null && !joining && (
        <>
          <p>Faites vos courses à plusieurs : partagez ce panier avec d’autres villageois, et chacun y ajoute ses produits.</p>
          <div className="shared-actions">
            <button
              type="button"
              className="button-quiet"
              disabled={busy}
              onClick={() =>
                act(
                  () => openSharedCart().then((r) => r.shared),
                  (s) => `Panier partagé. Code à donner : ${s?.code.split('').join(' ')}.`,
                )
              }
            >
              Partager ce panier
            </button>
            <button type="button" className="link-button" onClick={() => setJoining(true)}>
              Rejoindre un panier partagé
            </button>
          </div>
        </>
      )}

      {shared === null && joining && (
        <form className="shared-join" onSubmit={join} noValidate>
          <label htmlFor={inputId}>Code du panier partagé</label>
          <input
            id={inputId}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={8}
            aria-describedby={hintId}
            aria-invalid={error ? true : undefined}
            // eslint-disable-next-line jsx-a11y/no-autofocus
            autoFocus
          />
          <p id={hintId} className="table-note">
            6 lettres et chiffres, donnés par le villageois qui a partagé son panier. Votre propre panier est gardé de côté : vous le
            retrouverez en quittant le partage.
          </p>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <div className="shared-actions">
            <button type="submit" disabled={busy}>
              Rejoindre
            </button>
            <button
              type="button"
              className="button-quiet"
              onClick={() => {
                setJoining(false);
                setError('');
              }}
            >
              Annuler
            </button>
          </div>
        </form>
      )}

      {shared?.role === 'owner' && (
        <>
          <p>Vous partagez ce panier. Donnez ce code aux villageois qui le rempliront avec vous :</p>
          <p className="shared-code">
            <span aria-hidden="true">{shared.code}</span>
            <span className="visually-hidden">{shared.code.split('').join(' ')}</span>
          </p>
          <p>
            {shared.members.length === 0
              ? 'Personne ne l’a encore rejoint.'
              : `Avec ${list(shared.members)}. Les produits qu’ils ajoutent portent leur identifiant. Vous seul paierez ce panier.`}
          </p>
          <div className="shared-actions">
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() =>
                act(
                  () => leaveSharedCart().then(() => null),
                  () => 'Partage arrêté. Le panier n’est plus partagé.',
                )
              }
            >
              Arrêter le partage
            </button>
          </div>
        </>
      )}

      {shared?.role === 'member' && (
        <>
          <p>
            Vous remplissez le panier partagé de <strong>{shared.owner}</strong>
            {shared.members.length > 1 && `, avec ${list(shared.members.filter((m) => m !== account?.id))}`}. C’est {shared.owner} qui le
            paiera.
          </p>
          <div className="shared-actions">
            <button
              type="button"
              className="link-button"
              disabled={busy}
              onClick={() =>
                act(
                  () => leaveSharedCart().then(() => null),
                  () => 'Vous avez quitté le panier partagé : vous retrouvez votre panier.',
                )
              }
            >
              Quitter le panier partagé
            </button>
          </div>
        </>
      )}
      {shared !== null && error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
    </section>
  );
}
