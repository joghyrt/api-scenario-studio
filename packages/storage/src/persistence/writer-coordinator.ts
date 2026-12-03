import { AsyncLocalStorage } from 'node:async_hooks';
import { performance } from 'node:perf_hooks';
import { clearTimeout, setTimeout } from 'node:timers';
import { requireAnchor } from '../fs/root.js';
import type { AuthorizedWorkspaceRoot } from '../fs/root.js';

const waitLimit = 10_000;
const maxWaiting = 3;
const maxDomains = 4;
const drainLimit = 30_000;

export type AdmissionCode = 'QUEUE_FULL' | 'QUEUE_TIMEOUT' | 'ABORTED' | 'NON_REENTRANT' | 'OWNERSHIP_UNCERTAIN';

interface Waiting {
  start(): void;
}

interface Domain {
  readonly key: string;
  readonly queue: Waiting[];
  bindings: number;
  active: boolean;
  recovery: boolean;
}

type Arm = (milliseconds: number, fire: () => void) => () => void;
type ShutdownOutcome = 'closed' | 'recovery-required';
type ShutdownObservation = ShutdownOutcome | 'pending';

interface Shutdown {
  observe(): Promise<ShutdownObservation>;
  complete(): void;
}

function timer(milliseconds: number, fire: () => void): () => void {
  const handle = setTimeout(fire, milliseconds);
  return () => clearTimeout(handle);
}

/** Registry state lasts through drain. Quarantined identities occupy a bounded tombstone slot. */
export function createWriterRegistry(now: () => number, arm: Arm = timer) {
  const domains = new Map<string, Domain>();
  const running = new AsyncLocalStorage<Domain>();

  function forget(domain: Domain): void {
    if (!domain.recovery && domain.bindings === 0 && !domain.active && domain.queue.length === 0) domains.delete(domain.key);
  }

  return {
    bind(root: AuthorizedWorkspaceRoot) {
      const { dev, ino } = requireAnchor(root).identity;
      const key = String(dev) + ':' + String(ino);
      const existing = domains.get(key);
      if (existing === undefined && domains.size === maxDomains) return undefined;
      const domain: Domain = existing ?? { key, queue: [], bindings: 0, active: false, recovery: false };
      if (domain.bindings === maxDomains) return undefined;
      domains.set(key, domain);
      domain.bindings += 1;
      const stop = new AbortController();
      const awaiting = new Set<Promise<unknown>>();
      let shutdown: Shutdown | undefined;

      return {
        recoveryRequired: () => domain.recovery,
        draining: () => awaiting.size > 0,
        run<Result, Failure extends string>(
          signal: AbortSignal, expiresAt: number, check: () => Failure | undefined,
          execute: (signal: AbortSignal, quarantine: () => void) => Promise<Result>,
        ): Promise<{ status: 'settled'; value: Result } | { status: 'rejected'; code: AdmissionCode | Failure }> {
          if (shutdown !== undefined || signal.aborted) return Promise.resolve({ status: 'rejected', code: 'ABORTED' });
          if (running.getStore() === domain) return Promise.resolve({ status: 'rejected', code: 'NON_REENTRANT' });
          if (domain.recovery) return Promise.resolve({ status: 'rejected', code: 'OWNERSHIP_UNCERTAIN' });
          if (domain.active && domain.queue.length >= maxWaiting) return Promise.resolve({ status: 'rejected', code: 'QUEUE_FULL' });
          const combined = AbortSignal.any([signal, stop.signal]);
          const enqueued = now();
          const deadline = enqueued + waitLimit;
          const operation = new Promise<{ status: 'settled'; value: Result } | { status: 'rejected'; code: AdmissionCode | Failure }>(
            (resolve, reject) => {
              let disarm: (() => void) | undefined;
              function remove(): void {
                disarm?.();
                combined.removeEventListener('abort', aborted);
                const index = domain.queue.indexOf(waiting);
                if (index >= 0) domain.queue.splice(index, 1);
              }
              function fail(code: AdmissionCode | Failure): void {
                remove();
                resolve({ status: 'rejected', code });
              }
              function aborted(): void { fail('ABORTED'); }
              function due(): AdmissionCode | Failure | undefined {
                if (combined.aborted) return 'ABORTED';
                if (domain.recovery) return 'OWNERSHIP_UNCERTAIN';
                const waited = now() - enqueued;
                if (!Number.isFinite(waited) || waited < 0 || waited >= waitLimit) return 'QUEUE_TIMEOUT';
                return check();
              }
              const waiting: Waiting = {
                start() {
                  const failure = due();
                  if (failure !== undefined) { fail(failure); return; }
                  remove();
                  domain.active = true;
                  void Promise.resolve().then(() => running.run(domain, async () => {
                    try {
                      const value = await execute(combined, () => { domain.recovery = true; });
                      resolve({ status: 'settled', value });
                    } catch (error) {
                      reject(error instanceof Error ? error : new Error('Writer operation failed.'));
                    } finally {
                      domain.active = false;
                      while (!domain.active && domain.queue.length > 0) domain.queue[0]?.start();
                      forget(domain);
                    }
                  })).catch((error: unknown) => reject(error instanceof Error ? error : new Error('Writer admission failed.')));
                },
              };
              function awaitDeadline(): void {
                const remaining = Math.min(deadline, expiresAt) - now();
                disarm = arm(Math.max(1, remaining), () => {
                  const failure = due();
                  if (failure !== undefined) fail(failure);
                  else awaitDeadline();
                });
              }
              if (domain.active) {
                domain.queue.push(waiting);
                combined.addEventListener('abort', aborted, { once: true });
                awaitDeadline();
              } else waiting.start();
            },
          );
          awaiting.add(operation);
          function settled(): void {
            awaiting.delete(operation);
            if (awaiting.size === 0) shutdown?.complete();
          }
          void operation.then(settled, settled);
          return operation;
        },

        close(): Promise<ShutdownObservation> {
          if (shutdown === undefined) {
            const deadline = now() + drainLimit;
            let resolveObservation: ((outcome: ShutdownObservation) => void) | undefined;
            const observation = new Promise<ShutdownObservation>((resolve) => { resolveObservation = resolve; });
            let final: Promise<ShutdownOutcome> | undefined;
            let disarm: (() => void) | undefined;

            function report(outcome: ShutdownObservation): void {
              disarm?.();
              disarm = undefined;
              resolveObservation?.(outcome);
              resolveObservation = undefined;
            }

            shutdown = {
              observe() {
                if (final !== undefined) return final;
                if (now() >= deadline) report('pending');
                return observation;
              },
              complete() {
                if (final !== undefined) return;
                const outcome = domain.recovery ? 'recovery-required' : 'closed';
                final = Promise.resolve(outcome);
                report(outcome);
              },
            };
            disarm = arm(drainLimit, () => report('pending'));
            stop.abort();
            domain.bindings -= 1;
            forget(domain);
            if (awaiting.size === 0) shutdown.complete();
          }
          return shutdown.observe();
        },
      };
    },
  };
}

export type WriterRegistry = ReturnType<typeof createWriterRegistry>;
export type WriterBinding = NonNullable<ReturnType<WriterRegistry['bind']>>;
export const writerRegistry = createWriterRegistry(() => performance.now());
