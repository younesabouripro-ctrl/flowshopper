import { afterEach, describe, expect, it, vi } from 'vitest';
import { purposeOf, setTrackingConsent, setTrackingUser, track, trackFeature } from '../src/lib/tracking';

/** Vide la file comme à la fermeture de la page, et rend les types envoyés. */
function sentTypes(fetchMock: ReturnType<typeof vi.fn>): string[] {
  window.dispatchEvent(new Event('pagehide'));
  return fetchMock.mock.calls.flatMap(([, init]) => JSON.parse(String((init as RequestInit).body)).events.map((e: { type: string }) => e.type));
}

afterEach(() => {
  setTrackingConsent(null);
  vi.unstubAllGlobals();
});

describe('aucun événement sans le consentement correspondant', () => {
  it('associe chaque événement à son consentement', () => {
    expect(purposeOf('product_viewed')).toBe('personalization');
    expect(purposeOf('feature_used')).toBe('analytics');
    expect(purposeOf('order_placed')).toBeNull();
  });

  it('n’envoie rien tant que rien n’est choisi, puis seulement ce qui est accepté', () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
    vi.stubGlobal('fetch', fetchMock);
    setTrackingUser('V-0042');

    setTrackingConsent(null);
    track('product_viewed', { product_id: 'FS-0001' });
    trackFeature('search');
    expect(sentTypes(fetchMock)).toEqual([]);

    setTrackingConsent({ personalization: false, analytics: true });
    track('product_viewed', { product_id: 'FS-0001' });
    trackFeature('search');
    expect(sentTypes(fetchMock)).toEqual(['feature_used']);
  });

  it('au retrait du consentement, les événements encore en file sont oubliés', () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 202 })));
    vi.stubGlobal('fetch', fetchMock);
    setTrackingConsent({ personalization: true, analytics: true });
    track('product_viewed', { product_id: 'FS-0001' });
    trackFeature('category_filter');

    setTrackingConsent({ personalization: false, analytics: true });
    expect(sentTypes(fetchMock)).toEqual(['feature_used']);
  });
});
