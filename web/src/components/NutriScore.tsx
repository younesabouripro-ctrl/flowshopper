export function NutriScore({ value }: { value: string | null }) {
  if (!value) return <span className="nutriscore nutriscore-none">Nutri-Score non renseigné</span>;
  return (
    <span className={`nutriscore nutriscore-${value.toLowerCase()}`}>
      Nutri-Score <strong>{value}</strong>
    </span>
  );
}
