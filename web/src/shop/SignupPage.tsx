import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { PinInput } from '../components/PinInput';
import { useAuth } from '../lib/auth';

/** Nouveau villageois : il choisit un PIN, le serveur lui attribue un identifiant à noter. */
export function SignupPage() {
  const { signup } = useAuth();
  const [pin, setPin] = useState('');
  const [pinConfirm, setPinConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const done = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    document.title = 'Créer mon compte · Flowshopper';
  }, []);

  useEffect(() => {
    if (createdId) done.current?.focus();
  }, [createdId]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const account = await signup(pin, pinConfirm);
      setCreatedId(account.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Une erreur est survenue.');
    } finally {
      setBusy(false);
    }
  }

  if (createdId) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h1 ref={done} tabIndex={-1}>
            Votre compte est créé
          </h1>
          <p className="auth-intro">Notez bien votre identifiant : il vous servira, avec votre code PIN, à chaque connexion.</p>
          <p className="new-id" aria-label={`Votre identifiant : ${createdId}`}>
            {createdId}
          </p>
          {/* Première visite : trois questions facultatives avant les courses */}
          <Link to="/bienvenue" className="button-link">
            Continuer
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-page">
      <div className="auth-card">
        <h1>Créer mon compte</h1>
        <p className="auth-intro">Choisissez un code PIN à 4 chiffres. Nous vous donnerons ensuite votre identifiant.</p>
        <form onSubmit={onSubmit} className="auth-form" noValidate>
          <PinInput id="signup-pin" label="Code PIN" value={pin} onChange={setPin} autoComplete="new-password" />
          <PinInput
            id="signup-pin-confirm"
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
            {busy ? 'Création…' : 'Créer mon compte'}
          </button>
        </form>
        <p className="auth-switch">
          Déjà un compte ? <Link to="/connexion">Se connecter</Link>
        </p>
      </div>
    </div>
  );
}
