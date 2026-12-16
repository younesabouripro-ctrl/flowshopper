import '@testing-library/jest-dom/vitest';
import { beforeEach, vi } from 'vitest';
import { FakeWebSocket } from './fake-websocket';

// Par défaut, le visiteur a déjà accepté (choix gardé dans le navigateur) : le bandeau ne gêne pas les autres tests.
// Les tests du bandeau (consent.test.tsx) vident ce choix.
beforeEach(() => {
  // Pas de vraie connexion temps réel pendant les tests : un WebSocket simulé (test/fake-websocket.ts).
  FakeWebSocket.instances = [];
  vi.stubGlobal('WebSocket', FakeWebSocket);
  localStorage.clear();
  localStorage.setItem('flowshopper.consent', JSON.stringify({ personalization: true, analytics: true, version: '2026-12-02' }));
});
