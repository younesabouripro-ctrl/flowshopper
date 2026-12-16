/**
 * Simulateur de trafic : npm run simulate (SIMULATOR.md).
 * Options : --sessions 40 --concurrency 4 --delay 150 --seed 42 --site http://localhost:3001
 * Le site doit tourner (npm run dev) avec le même SIMULATOR_KEY dans le .env.
 */
import { config } from '../config.js';
import { createRandom, PROFILES } from './profiles.js';
import { runSession, type SessionResult } from './session.js';

export interface RunOptions {
  sessions: number;
  concurrency: number;
  delayMs: number;
  seed: number;
  site: string;
  key: string;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
}

export async function simulate(opts: RunOptions): Promise<SessionResult[]> {
  const rnd = createRandom(opts.seed);
  const results: SessionResult[] = [];
  let next = 0;
  const worker = async () => {
    while (next < opts.sessions) {
      next += 1;
      const profile = rnd.weighted(PROFILES);
      const r = await runSession(profile, rnd, { site: opts.site, key: opts.key, delayMs: opts.delayMs, fetchImpl: opts.fetchImpl });
      results.push(r);
      opts.log?.(
        `  ${String(results.length).padStart(3)}. ${r.profile.padEnd(11)} ${(r.villager ?? 'visiteur').padEnd(8)} ` +
          `perso. ${r.consent.personalization ? 'oui' : 'non'}, stats ${r.consent.analytics ? 'oui' : 'non'} : ` +
          `${r.events} événements${r.errors.length ? ` (${r.errors.length} erreurs)` : ''}`,
      );
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, opts.concurrency) }, worker));
  return results;
}

function arg(name: string, fallback: string) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

async function main() {
  const key = process.env.SIMULATOR_KEY ?? '';
  if (!key) {
    console.error('SIMULATOR_KEY est vide : ajoutez-le au .env (même valeur pour le site), puis relancez le site.');
    process.exit(1);
  }
  const opts: RunOptions = {
    sessions: Number(arg('sessions', '40')),
    concurrency: Number(arg('concurrency', '4')),
    delayMs: Number(arg('delay', '150')),
    seed: Number(arg('seed', String(Date.now() % 100000))),
    site: arg('site', `http://localhost:${config.port}`).replace(/\/+$/, ''),
    key,
    log: (l) => console.log(l),
  };
  console.log(`Simulateur de trafic : ${opts.sessions} sessions vers ${opts.site} (graine ${opts.seed})`);
  const started = Date.now();
  const results = await simulate(opts);
  const sum = (f: (r: SessionResult) => number) => results.reduce((s, r) => s + f(r), 0);
  const errors = results.flatMap((r) => r.errors);
  console.log(`\nTerminé en ${((Date.now() - started) / 1000).toFixed(1)} s.`);
  for (const p of PROFILES) console.log(`  ${p.label} : ${results.filter((r) => r.profile === p.name).length} sessions`);
  console.log(`  Événements envoyés : ${sum((r) => r.events)} (acceptés ${sum((r) => r.accepted)}, refusés ${sum((r) => r.rejected)})`);
  if (errors.length) {
    console.log(`  ${errors.length} erreurs, par exemple : ${errors.slice(0, 3).join(' ; ')}`);
    if (errors.some((e) => e.startsWith('route du simulateur') || e.startsWith('clé du simulateur'))) {
      console.log('  → Mettez la même valeur de SIMULATOR_KEY dans le .env pour le site et le simulateur, puis relancez npm run dev.');
    }
  }
  console.log('Les sessions sont marquées « simulées » : le back-office les exclut par défaut (case à décocher).');
}

if (import.meta.url === `file://${process.argv[1]}`) void main();
