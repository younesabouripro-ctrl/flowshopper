import { ApiError, postJson } from '../lib/api';
import type { Alert, AlertList, FlowData, RecoUsageData, SalesData, VillagerDetail, VillagerSummary } from './types';

async function get<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal, headers: { Accept: 'application/json' } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, body?.message ?? `Erreur ${res.status}`, body?.error ?? null, body ?? {});
  return body as T;
}

const sim = (exclude: boolean) => (exclude ? '' : 'simulated=include');

export const fetchSales = (period: string, signal?: AbortSignal) => get<SalesData>(`/api/admin/sales?period=${period}`, signal);
export const fetchVillagers = (q: string, signal?: AbortSignal) =>
  get<{ total: number; items: VillagerSummary[] }>(`/api/admin/villagers?q=${encodeURIComponent(q)}`, signal);
export const fetchVillager = (pseudonym: string, signal?: AbortSignal) =>
  get<VillagerDetail>(`/api/admin/villagers/${encodeURIComponent(pseudonym)}`, signal);
export const fetchFlow = (excludeSimulated: boolean, signal?: AbortSignal) => get<FlowData>(`/api/admin/flow?${sim(excludeSimulated)}`, signal);
export const fetchRecoUsage = (excludeSimulated: boolean, signal?: AbortSignal) =>
  get<RecoUsageData>(`/api/admin/recommendations?${sim(excludeSimulated)}`, signal);
export const fetchAlerts = (signal?: AbortSignal) => get<AlertList>('/api/admin/alerts', signal);
export const acknowledgeAlert = (id: number) => postJson<Alert>(`/api/admin/alerts/${id}/ack`);
