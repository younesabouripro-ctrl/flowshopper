import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { fetchPreferences, savePreferences } from '../lib/api';
import { allergenLabel, categoryLabel, dietLabel } from '../lib/format';
import type { Preferences, PreferencesWithOptions } from '../lib/types';
import { trackFeature } from '../lib/tracking';

type Props = {
  submitLabel: string;
  /** Après l'enregistrement (par exemple, aller à la boutique). */
  onSaved?: (prefs: Preferences) => void;
  /** Lien ou bouton secondaire à côté de l'enregistrement (« Passer cette étape »). */
  secondary?: ReactNode;
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Les trois questions de la première visite et du profil. Tout est facultatif ;
 * seul ce que le villageois coche est enregistré et partagé avec le service de recommandation.
 */
export function PreferencesForm({ submitLabel, onSaved, secondary }: Props) {
  const [data, setData] = useState<PreferencesWithOptions | null>(null);
  const [chosen, setChosen] = useState<Preferences>({ diets: [], allergens: [], favoriteCategories: [] });
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    fetchPreferences(ctrl.signal)
      .then((d) => {
        setData(d);
        setChosen({ diets: d.diets, allergens: d.allergens, favoriteCategories: d.favoriteCategories });
      })
      .catch((err: Error) => {
        if (err.name !== 'AbortError') setError(err.message);
      });
    return () => ctrl.abort();
  }, []);

  const toggle = (field: keyof Preferences, value: string) =>
    setChosen((c) => ({ ...c, [field]: c[field].includes(value) ? c[field].filter((v) => v !== value) : [...c[field], value] }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setStatus('');
    try {
      const saved = await savePreferences(chosen);
      setStatus('Préférences enregistrées.');
      trackFeature('preferences_saved');
      onSaved?.(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible.');
    } finally {
      setBusy(false);
    }
  }

  if (!data) {
    return error ? (
      <p role="alert" className="form-error">
        {error}
      </p>
    ) : (
      <p aria-live="polite">Chargement de vos préférences…</p>
    );
  }

  const group = (field: keyof Preferences, legend: string, hint: string, values: string[], label: (v: string) => string) => (
    <fieldset className="choices">
      <legend>{legend}</legend>
      <p className="field-hint" id={`hint-${field}`}>
        {hint}
      </p>
      <div className="choice-list">
        {values.map((v) => (
          <label key={v} className="choice">
            <input
              type="checkbox"
              checked={chosen[field].includes(v)}
              onChange={() => toggle(field, v)}
              aria-describedby={`hint-${field}`}
            />
            <span>{label(v)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );

  return (
    <form className="preferences-form" onSubmit={onSubmit}>
      {group('diets', 'Votre régime alimentaire', 'Les produits alimentaires proposés le respecteront.', data.options.diets, dietLabel)}
      {group(
        'allergens',
        'Vos allergies',
        'Aucun produit qui en contient, ou dont les allergènes ne sont pas renseignés, ne vous sera proposé. Vérifiez toujours l’étiquette.',
        data.options.allergens,
        (a) => capitalize(allergenLabel(a)),
      )}
      {group('favoriteCategories', 'Vos rayons préférés', 'Pour vous proposer d’abord ce qui vous intéresse.', data.options.categories, categoryLabel)}

      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <div className="preferences-actions">
        <button type="submit" className="button-cta" disabled={busy}>
          {busy ? 'Enregistrement…' : submitLabel}
        </button>
        {secondary}
      </div>
      <p role="status" className="preferences-status">
        {status}
      </p>
    </form>
  );
}
