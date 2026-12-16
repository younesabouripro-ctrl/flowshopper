import { type FormEvent, useId, useState } from 'react';
import { type ConsentChoice, useConsent } from '../lib/consent';

const OPTIONS: { key: keyof ConsentChoice; title: string; hint: string }[] = [
  {
    key: 'personalization',
    title: 'Suggestions personnalisées',
    hint: 'Les produits que vous regardez, cherchez et mettez au panier, et vos préférences, sont partagés avec notre service de recommandation pour vous rappeler vos produits habituels.',
  },
  {
    key: 'analytics',
    title: 'Statistiques d’usage',
    hint: 'Nous comptons les fonctions utilisées (par exemple « Tout ajouter au panier ») pour améliorer la boutique. Ces chiffres restent chez nous.',
  },
];

type Props = {
  initial: ConsentChoice | null;
  submitLabel: string;
  onSubmit(choice: ConsentChoice): void | Promise<void>;
  busy?: boolean;
  /** Placé sur la première case quand le formulaire s'ouvre depuis le bandeau. */
  autoFocus?: boolean;
};

/** Deux cases séparées, décochées par défaut : rien n'est accepté sans un geste du villageois. */
export function ConsentForm({ initial, submitLabel, onSubmit, busy = false, autoFocus = false }: Props) {
  const [values, setValues] = useState<ConsentChoice>(initial ?? { personalization: false, analytics: false });
  const id = useId();

  function submit(e: FormEvent) {
    e.preventDefault();
    void onSubmit(values);
  }

  return (
    <form className="consent-form" onSubmit={submit}>
      <fieldset className="consent-options">
        <legend className="visually-hidden">Ce que vous acceptez</legend>
        {OPTIONS.map((o, i) => (
          <div className="consent-option" key={o.key}>
            <input
              type="checkbox"
              id={`${id}-${o.key}`}
              aria-describedby={`${id}-${o.key}-hint`}
              checked={values[o.key]}
              autoFocus={autoFocus && i === 0}
              onChange={(e) => setValues((v) => ({ ...v, [o.key]: e.target.checked }))}
            />
            <div>
              <label htmlFor={`${id}-${o.key}`}>{o.title}</label>
              <p id={`${id}-${o.key}-hint`} className="consent-hint">
                {o.hint}
              </p>
            </div>
          </div>
        ))}
      </fieldset>
      <button type="submit" disabled={busy}>
        {submitLabel}
      </button>
    </form>
  );
}

/** Réglages modifiables à tout moment (profil, page « Vos données et vos choix »). */
export function ConsentSettings() {
  const { choice, ready, decide } = useConsent();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  if (!ready) return <p aria-live="polite">Chargement…</p>;

  async function save(c: ConsentChoice) {
    setBusy(true);
    setStatus('');
    try {
      await decide(c);
      setStatus('Vos choix sont enregistrés.');
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Enregistrement impossible, réessayez.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="consent-settings">
      <p className="consent-current">
        {choice === null
          ? 'Vous n’avez encore rien choisi : rien n’est enregistré.'
          : `Aujourd’hui : suggestions personnalisées ${choice.personalization ? 'acceptées' : 'refusées'}, statistiques d’usage ${choice.analytics ? 'acceptées' : 'refusées'}.`}
      </p>
      {/* key : le formulaire repart du choix enregistré quand il change */}
      <ConsentForm key={JSON.stringify(choice)} initial={choice} submitLabel="Enregistrer mes choix" onSubmit={save} busy={busy} />
      <p role="status" className="preferences-status">
        {status}
      </p>
    </div>
  );
}
