/** Case commune aux vues d'usage : les sessions du simulateur de trafic sont exclues par défaut. */
export function SimulatedToggle({ exclude, onChange }: { exclude: boolean; onChange(exclude: boolean): void }) {
  return (
    <label className="bo-check">
      <input type="checkbox" checked={exclude} onChange={(e) => onChange(e.target.checked)} />
      Exclure les sessions simulées
    </label>
  );
}
