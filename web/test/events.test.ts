import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEventQueue } from '../src/lib/events';

const ev = (n: number) => ({ type: 'product_viewed', session_id: 's', occurred_at: '2026-11-24T10:00:00Z', product_id: `FS-${n}` });
const ok = () => Promise.resolve(new Response(null, { status: 202 }));
const sentEvents = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string).events;

describe('createEventQueue', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('envoie par lots au bout de l’intervalle, sans rien envoyer si la file est vide', async () => {
    const fetchImpl = vi.fn<typeof fetch>(ok);
    const q = createEventQueue({ endpoint: '/api/events', fetchImpl, flushIntervalMs: 1000, beacon: null });
    q.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchImpl).not.toHaveBeenCalled();
    q.track(ev(1));
    q.track(ev(2));
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(sentEvents(fetchImpl.mock.calls[0])).toHaveLength(2);
    expect((fetchImpl.mock.calls[0][1] as RequestInit).keepalive).toBe(true);
    q.stop();
  });

  it('envoie tout de suite quand le lot est plein', async () => {
    const fetchImpl = vi.fn<typeof fetch>(ok);
    const q = createEventQueue({ endpoint: '/e', fetchImpl, maxBatch: 3, beacon: null });
    [1, 2, 3].forEach((n) => q.track(ev(n)));
    await vi.runOnlyPendingTimersAsync();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(q.size()).toBe(0);
  });

  it('garde les événements si le réseau ou le serveur échoue, et les renvoie ensuite', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('réseau coupé'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementation(ok);
    const q = createEventQueue({ endpoint: '/e', fetchImpl, beacon: null });
    q.track(ev(1));
    await q.flush();
    expect(q.size()).toBe(1);
    await q.flush();
    expect(q.size()).toBe(1);
    await q.flush();
    expect(q.size()).toBe(0);
  });

  it('abandonne un lot refusé (4xx) au lieu de le renvoyer en boucle', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(new Response(null, { status: 400 })));
    const q = createEventQueue({ endpoint: '/e', fetchImpl, beacon: null });
    q.track(ev(1));
    await q.flush();
    expect(q.size()).toBe(0);
  });

  it('limite la taille de la file en abandonnant les plus anciens', () => {
    const q = createEventQueue({ endpoint: '/e', fetchImpl: vi.fn(ok), maxQueue: 3, maxBatch: 100, beacon: null });
    [1, 2, 3, 4, 5].forEach((n) => q.track(ev(n)));
    expect(q.size()).toBe(3);
  });

  it('vide la file avec sendBeacon quand la page se ferme ou est masquée', () => {
    const beacon = vi.fn(() => true);
    const target = new EventTarget() as unknown as Window;
    let hidden = false;
    const q = createEventQueue({ endpoint: '/e', fetchImpl: vi.fn(ok), beacon, target, maxBatch: 2, isHidden: () => hidden });
    q.start();
    [1, 2, 3].forEach((n) => q.track(ev(n)));
    target.dispatchEvent(new Event('pagehide'));
    expect(beacon).toHaveBeenCalledTimes(1); // le premier lot de 2 était déjà parti en fetch
    q.track(ev(4));
    target.dispatchEvent(new Event('visibilitychange'));
    expect(beacon).toHaveBeenCalledTimes(1); // page encore visible : rien
    hidden = true;
    target.dispatchEvent(new Event('visibilitychange'));
    expect(beacon).toHaveBeenCalledTimes(2);
    expect(q.size()).toBe(0);
    q.stop();
  });

  it('se rabat sur fetch keepalive si sendBeacon refuse', () => {
    const fetchImpl = vi.fn<typeof fetch>(ok);
    const q = createEventQueue({ endpoint: '/e', fetchImpl, beacon: () => false });
    q.track(ev(1));
    q.flushOnExit();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
