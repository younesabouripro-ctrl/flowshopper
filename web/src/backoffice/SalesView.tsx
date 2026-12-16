import { useState } from 'react';
import { formatBells, formatDate, shortName } from '../lib/format';
import { fetchSales } from './api';
import { type ViewProps, useAdminData, useTitle } from './BackofficePage';
import { BarChart, DataTable, Stats, fmt } from './charts';

const PERIODS = [
  { value: '30', label: '30 derniers jours' },
  { value: '90', label: '90 derniers jours' },
  { value: 'all', label: 'Tout l’historique' },
];

const PAYMENT_STATUS: Record<string, string> = {
  pending: 'En attente du webhook',
  paid: 'Payé, commande confirmée',
  cancelled: 'Annulé ou expiré',
  failed: 'Échoué',
  refunded: 'Remboursé',
  refund_failed: 'À rembourser',
};

const dateTime = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Vue 1 : meilleures et pires ventes, stock bas, ruptures signalées au service de recommandation, paiements. */
export function SalesView({ refresh, onLoaded }: ViewProps) {
  useTitle('Ventes et stock');
  const [period, setPeriod] = useState('30');
  const { data, error } = useAdminData((s) => fetchSales(period, s), [period], refresh, onLoaded);
  const name = (p: { name: string; brand: string }) => shortName(p.name, p.brand);

  return (
    <section aria-labelledby="bo-title">
      <div className="bo-head">
        <h1 id="bo-title">Ventes et stock</h1>
        <div className="bo-filter">
          <label htmlFor="bo-period">Période</label>
          <select id="bo-period" value={period} onChange={(e) => setPeriod(e.target.value)}>
            {PERIODS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p aria-live="polite">Chargement…</p>}
      {data && (
        <>
          <p className="bo-note">
            Du {formatDate(data.from)} au {formatDate(data.to)} (dernier jour de l’historique de commandes).
          </p>
          <Stats
            items={[
              { label: 'Commandes', value: fmt(data.totals.orders) },
              { label: 'Articles vendus', value: fmt(data.totals.units) },
              { label: 'Chiffre d’affaires', value: formatBells(data.totals.revenue) },
              { label: 'Ruptures', value: fmt(data.outOfStock.length) },
            ]}
          />

          <div className="bo-grid">
            <section aria-labelledby="best-title" className="bo-panel">
              <h2 id="best-title">Meilleures ventes</h2>
              <BarChart caption="Meilleures ventes, en articles vendus" rows={data.best.map((p) => ({ label: name(p), value: p.units }))} />
              <DataTable id="best-table" caption="Les 10 produits les plus vendus" head={['Produit', 'Articles', 'Ventes', 'Stock']}>
                {data.best.map((p) => (
                  <tr key={p.id}>
                    <td>{name(p)}</td>
                    <td className="num">{fmt(p.units)}</td>
                    <td className="num">{formatBells(p.revenue)}</td>
                    <td className="num">{fmt(p.stock)}</td>
                  </tr>
                ))}
              </DataTable>
            </section>

            <section aria-labelledby="worst-title" className="bo-panel">
              <h2 id="worst-title">Pires ventes</h2>
              <p className="bo-note">Parmi les produits en stock : un produit en rupture ne pouvait pas se vendre.</p>
              <DataTable id="worst-table" caption="Les 10 produits en stock les moins vendus" head={['Produit', 'Articles', 'Stock']}>
                {data.worst.map((p) => (
                  <tr key={p.id}>
                    <td>{name(p)}</td>
                    <td className="num">{fmt(p.units)}</td>
                    <td className="num">{fmt(p.stock)}</td>
                  </tr>
                ))}
              </DataTable>
            </section>
          </div>

          <div className="bo-grid">
            <section aria-labelledby="low-title" className="bo-panel">
              <h2 id="low-title">Stock bas</h2>
              {data.lowStock.length === 0 ? (
                <p>Aucun produit à {data.lowStockThreshold} unités ou moins.</p>
              ) : (
                <DataTable id="low-table" caption={`${data.lowStock.length} produits à ${data.lowStockThreshold} unités ou moins`} head={['Produit', 'Stock']}>
                  {data.lowStock.map((p) => (
                    <tr key={p.id}>
                      <td>{name(p)}</td>
                      <td className="num">{fmt(p.stock)}</td>
                    </tr>
                  ))}
                </DataTable>
              )}
            </section>

            <section aria-labelledby="out-title" className="bo-panel">
              <h2 id="out-title">Ruptures signalées au service</h2>
              <p className="bo-note">
                {data.reportedCount} sur {data.outOfStock.length} signalées au service de recommandation, qui ne les propose plus.
              </p>
              <DataTable id="out-table" caption="Produits en rupture" head={['Produit', 'Signalée au service']}>
                {data.outOfStock.map((p) => (
                  <tr key={p.id}>
                    <td>{name(p)}</td>
                    <td className="num">{p.reportedAt ? dateTime.format(new Date(p.reportedAt)) : 'Pas encore'}</td>
                  </tr>
                ))}
              </DataTable>
            </section>
          </div>

          <section aria-labelledby="pay-title" className="bo-panel">
            <h2 id="pay-title">Paiements (Stripe, mode test)</h2>
            <p className="bo-note">
              {fmt(data.payments.counts.paid ?? 0)} payés, {fmt(data.payments.counts.pending ?? 0)} en attente du webhook,{' '}
              {fmt((data.payments.counts.cancelled ?? 0) + (data.payments.counts.failed ?? 0))} annulés ou échoués,{' '}
              {fmt(data.payments.counts.refunded ?? 0)} remboursés
              {data.payments.counts.refund_failed ? `, ${fmt(data.payments.counts.refund_failed)} à rembourser` : ''}. Une commande n’est
              créée qu’à la réception du webhook signé de Stripe.
            </p>
            {data.payments.latest.length === 0 ? (
              <p>Aucun paiement pour l’instant.</p>
            ) : (
              <DataTable id="pay-table" caption="Derniers paiements" head={['Date', 'Villageois', 'État', 'Commande', 'Montant']} textColumns={4}>
                {data.payments.latest.map((p) => (
                  <tr key={p.id}>
                    <td>{dateTime.format(new Date(p.createdAt))}</td>
                    <td>{p.villager ? `Villageois ${p.villager}` : 'Compte effacé'}</td>
                    <td>
                      {PAYMENT_STATUS[p.status] ?? p.status}
                      {p.failure && p.status !== 'paid' && <span className="bo-note"> — {p.failure}</span>}
                    </td>
                    <td>{p.orderId ?? '—'}</td>
                    <td className="num">{formatBells(p.totalBells)}</td>
                  </tr>
                ))}
              </DataTable>
            )}
          </section>
        </>
      )}
    </section>
  );
}
