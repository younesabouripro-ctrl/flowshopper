import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PinInput } from '../components/PinInput';
import { ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';

type Step = { kind: 'login' } | { kind: 'choose-pin'; id: string };

/** Connexion : identifiant (V-0042) + code PIN. Première connexion : le villageois choisit son PIN. */
export function LoginPage() {
  const { login, choosePin } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>({ kind: 'login' });
  const [id, setId] = useState('');
  const [pin, setPin] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = 'Se connecter · Flowshopper';
  }, []);

  // À chaque changement d'étape, le focus va sur le titre : le lecteur d'écran annonce la nouvelle étape.
  useEffect(() => {
    if (step.kind === 'choose-pin') title.current?.focus();
  }, [step]);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await action();
      navigate('/');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'pin_not_set') {
        setStep({ kind: 'choose-pin', id: String(err.data.id ?? id) });
        setPin('');
      } else {
        setError(err instanceof Error ? err.message : 'Une erreur est survenue.');
      }
    } finally {
      setBusy(false);
    }
  }

  const onLogin = (e: FormEvent) => {
    e.preventDefault();
    void run(() => login(id, pin));
  };

  const onChoosePin = (e: FormEvent) => {
    e.preventDefault();
    if (step.kind === 'choose-pin') void run(() => choosePin(step.id, pin, pinConfirm));
  };

  return (
    <div className="auth-page">
      <div className="auth-card">
        {step.kind === 'login' ? (
          <>
            <h1 ref={title} tabIndex={-1}>
              Se connecter
            </h1>
            <form onSubmit={onLogin} className="auth-form" noValidate>
              <div className="field">
                <label htmlFor="identifiant">Identifiant</label>
                <p className="field-hint" id="identifiant-hint">
                  Il commence par V, par exemple V-0042.
                </p>
                <input
                  id="identifiant"
                  autoComplete="username"
                  autoCapitalize="characters"
                  spellCheck={false}
                  aria-describedby="identifiant-hint"
                  value={id}
                  onChange={(e) => setId(e.target.value)}
                  required
                />
              </div>
              <PinInput id="pin" label="Code PIN (4 chiffres)" value={pin} onChange={setPin} autoComplete="current-password" />
              {error && (
                <p role="alert" className="form-error">
                  {error}
                </p>
              )}
              <button type="submit" disabled={busy}>
                {busy ? 'Connexion…' : 'Se connecter'}
              </button>
            </form>
            <p className="auth-switch">
              Nouveau sur l’île ? <Link to="/inscription">Créer mon compte</Link>
            </p>
          </>
        ) : (
          <>
            <p className="auth-context">Première connexion de {step.id}</p>
            <h1 ref={title} tabIndex={-1}>
              Choisissez votre code PIN
            </h1>
            <p className="auth-intro">Il vous servira à chaque connexion. Choisissez 4 chiffres faciles à retenir pour vous.</p>
            <form onSubmit={onChoosePin} className="auth-form" noValidate>
              <PinInput id="new-pin" label="Nouveau code PIN" value={pin} onChange={setPin} autoComplete="new-password" />
              <PinInput
                id="new-pin-confirm"
                label="Retapez le code PIN"
                value={pinConfirm}
                onChange={setPinConfirm}
                autoComplete="new-password"
              />
              {error && (
                <p role="alert" className="form-error">
                  {error}
                </p>
              )}
              <button type="submit" disabled={busy}>
                {busy ? 'Enregistrement…' : 'Enregistrer et me connecter'}
              </button>
            </form>
            <p className="auth-switch">
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setStep({ kind: 'login' });
                  setError(null);
                }}
              >
                Ce n’est pas mon identifiant
              </button>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
