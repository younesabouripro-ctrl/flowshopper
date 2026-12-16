import { formatAmount } from '../lib/format';

type Props = { bells: number; unitPrice?: string; size?: 'card' | 'large' };

/** Prix en grand, la monnaie en petit, le prix au kilo ou au litre dessous. */
export function PriceTag({ bells, unitPrice, size = 'card' }: Props) {
  return (
    <div className={`price-block price-block-${size}`}>
      <p className="price">
        <span className="price-amount">{formatAmount(bells)}</span> <span className="price-currency">clochettes</span>
      </p>
      {unitPrice && <p className="unit-price">{unitPrice}</p>}
    </div>
  );
}
