/** Réponses de /api/admin/* (server/src/services/admin.ts). Aucun identifiant de villageois : des pseudonymes. */

export interface ProductSales {
  id: string;
  name: string;
  brand: string;
  stock: number;
  units: number;
  revenue: number;
}

export interface SalesData {
  period: '30' | '90' | 'all';
  from: string;
  to: string;
  totals: { orders: number; units: number; revenue: number };
  best: ProductSales[];
  worst: ProductSales[];
  lowStockThreshold: number;
  lowStock: { id: string; name: string; brand: string; stock: number }[];
  outOfStock: { id: string; name: string; brand: string; reportedAt: string | null }[];
  reportedCount: number;
  /** Paiements Stripe (mode test) : nombre par état et les derniers. */
  payments: {
    counts: Partial<Record<'pending' | 'paid' | 'cancelled' | 'failed' | 'refunded' | 'refund_failed', number>>;
    latest: {
      id: string;
      villager: string | null;
      status: 'pending' | 'paid' | 'cancelled' | 'failed' | 'refunded' | 'refund_failed';
      totalBells: number;
      orderId: string | null;
      failure: string | null;
      createdAt: string;
      updatedAt: string;
    }[];
  };
}

export interface VillagerSummary {
  pseudonym: string;
  orders: number;
  events: number;
  lastActivity: string | null;
}

export interface VillagerDetail {
  pseudonym: string;
  account: { onSite: boolean; since: string | null };
  orders: {
    count: number;
    latest: { id: string; date: string; products: number; amount: number }[];
    topProducts: { id: string; name: string; units: number; orders: number }[];
  };
  events: {
    total: number;
    byType: { type: string; sent: number; pending: number; refused: number; site: number }[];
    latest: (Record<string, unknown> & { type: string; status: 'sent' | 'pending' | 'refused' | 'site'; reason: string | null })[];
  };
  preferences: { diets: string[]; allergens: string[]; favoriteCategories: string[]; pendingForService: boolean } | null;
  consents: { personalization: boolean; analytics: boolean; updatedAt: string } | null;
}

export interface FlowData {
  totals: { received: number; sent: number; pending: number; rejectedByService: number; rejectedBySite: number };
  byType: { type: string; received: number; sent: number; pending: number; rejectedByService: number }[];
  hourly: { hour: string; received: number; sent: number; rejectedByService: number; rejectedBySite: number }[];
  siteRejections: { at: string; type: string | null; reason: string }[];
  serviceRejections: { at: string; type: string; reason: string }[];
  waiting: { preferences: number; erasures: number };
}

export interface RecoUsageData {
  features: { feature: string; blocks: number; shown: number; clicked: number; dismissed: number; clickRate: number | null }[];
  adds: { source: string; adds: number; units: number }[];
  usage: { name: string; uses: number; sessions: number; villagers: number; firstUse: string | null }[];
  sessions: number;
  simulatedSessions: number;
}

/** Alerte du back-office (bonus) : ouverte tant que le problème dure ; « Vu » la marque comme lue. */
export interface Alert {
  id: number;
  kind: 'stock_out' | 'stock_low' | 'reco_down' | 'events_rejected' | 'payment_refund' | 'payment_no_webhook';
  severity: 'critical' | 'warning';
  title: string;
  detail: string;
  count: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
  acknowledgedAt: string | null;
  acknowledgedBy: string | null;
}

export interface AlertList {
  open: Alert[];
  resolved: Alert[];
  unread: number;
}
