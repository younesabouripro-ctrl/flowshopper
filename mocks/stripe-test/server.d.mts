import type { Server } from 'node:http';

/** Types du faux Stripe (server.mjs), pour l'importer depuis les tests TypeScript. */
export function sign(payload: string, secret: string, timestamp?: number): string;
export function parseForm(body: string): Record<string, unknown>;
export function createFakeStripe(opts: {
  webhookUrl: string;
  webhookSecret: string;
  webhookDelayMs?: number;
  publicUrl: string;
  log?: (message: string) => void;
}): Server;
