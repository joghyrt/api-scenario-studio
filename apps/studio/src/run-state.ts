import { useEffect, useRef, useState } from 'react';
import type { RunDetail, RunList, RunRequest, RunSummary } from '@api-scenario-studio/control-server';
import { describe, opaqueId } from './client.js';
import type { StudioClient } from './client.js';
import { runText } from './run-text.js';

const phaseOrder = { running: 0, cancelling: 1, settled: 2 } as const;

export function useRuns(client: StudioClient | undefined) {
  const [records, setRecords] = useState<readonly RunSummary[]>([]);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string>();
  const [unknown, setUnknown] = useState<string>();
  const [selected, setSelected] = useState<string>();
  const [pending, setPending] = useState(false);
  const [detail, setDetail] = useState<RunDetail>();
  const [missing, setMissing] = useState<string>();
  const [listed, setListed] = useState(false);
  const lock = useRef(false);
  const poll = useRef<(supersede?: boolean) => Promise<RunList | undefined>>(() => Promise.resolve(undefined));
  const selectedSummary = records.find(({ id }) => id === selected);
  const phase = selectedSummary?.phase;
  const expired = selected !== undefined && (missing === selected || (listed && selectedSummary === undefined));

  useEffect(() => {
    if (client === undefined) return;
    const active = client;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let read: AbortController | undefined;
    let pendingRead: Promise<RunList | undefined> | undefined;
    let backoff = 500;
    function cancelTimer() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    }
    function schedule(wait: number) {
      if (!disposed && !document.hidden) timer = setTimeout(() => { refresh().catch(() => setStale(true)); }, wait);
    }
    function refresh(supersede = false): Promise<RunList | undefined> {
      cancelTimer();
      if (supersede) read?.abort();
      if (disposed || document.hidden) return Promise.resolve(undefined);
      if (pendingRead !== undefined && read?.signal.aborted !== true) return pendingRead;
      if (pendingRead !== undefined) return pendingRead.then(() => refresh());
      const request = new AbortController();
      read = request;
      pendingRead = active.runs(request.signal).then((list) => {
        if (disposed || request.signal.aborted) return undefined;
        backoff = 500;
        setRecords(list.runs);
        setListed(true);
        setStale(false);
        if (list.runs.some(({ phase }) => phase !== 'settled')) schedule(500);
        return list;
      }).catch(() => {
        if (!disposed && !request.signal.aborted) {
          setStale(true);
          schedule(backoff);
          backoff = Math.min(5_000, backoff * 2);
        }
        return undefined;
      }).finally(() => { pendingRead = undefined; read = undefined; });
      return pendingRead;
    }
    function visible() {
      if (document.hidden) { cancelTimer(); read?.abort(); }
      else refresh().catch(() => setStale(true));
    }
    poll.current = refresh;
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    refresh().catch(() => setStale(true));
    return () => {
      disposed = true;
      read?.abort();
      cancelTimer();
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
    };
  }, [client]);

  useEffect(() => {
    if (client === undefined || selected === undefined || phase !== 'settled' || expired) return;
    const active = client;
    const id = selected;
    const read = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let backoff = 500;
    let waiting = false;
    let finished = false;
    function fetchDetail() {
      if (document.hidden || waiting || finished) return;
      waiting = true;
      void active.run(id, read.signal).then((result) => {
        if (!read.signal.aborted) { finished = true; setDetail(result); }
      }).catch((failure: unknown) => {
        if (read.signal.aborted) return;
        if (describe(failure).code === 'RUN_NOT_FOUND') {
          finished = true;
          setDetail(undefined);
          setMissing(id);
        }
        else if (!document.hidden) {
          timer = setTimeout(() => { timer = undefined; fetchDetail(); }, backoff);
          backoff = Math.min(5_000, backoff * 2);
        }
      }).finally(() => { waiting = false; });
    }
    function visible() {
      if (document.hidden) {
        clearTimeout(timer);
        timer = undefined;
      }
      else if (timer === undefined) fetchDetail();
    }
    fetchDetail();
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    return () => {
      read.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
    };
  }, [client, selected, phase, expired]);

  function select(id: string) {
    if (id === selected) return;
    setSelected(id);
    setDetail(undefined);
    setMissing(undefined);
    setError(undefined);
  }
  function remember(summary: RunSummary) {
    setRecords((prior) => {
      const current = prior.find(({ id }) => id === summary.id);
      if (current === undefined) return [summary, ...prior];
      if (phaseOrder[current.phase] > phaseOrder[summary.phase] || current.elapsedMs > summary.elapsedMs) return prior;
      return prior.map((item) => item.id === summary.id ? summary : item);
    });
  }
  async function reconcile(requestId: string): Promise<boolean> {
    const list = await poll.current(true);
    const admitted = list?.runs.find((item) => item.requestId === requestId);
    if (admitted === undefined) {
      setUnknown(requestId);
      return false;
    }
    select(admitted.id);
    setUnknown(undefined);
    return true;
  }
  async function start(action: { input: RunRequest } | { repeat: string }): Promise<boolean> {
    if (client === undefined || lock.current) return false;
    lock.current = true;
    setPending(true);
    setUnknown(undefined);
    setError(undefined);
    const requestId = opaqueId();
    try {
      const admitted = 'input' in action ? await client.startRun(action.input, requestId)
        : await client.repeatRun(action.repeat, requestId);
      remember(admitted);
      select(admitted.id);
      poll.current(true).catch(() => setStale(true));
      return true;
    }
    catch (failure) {
      const issue = describe(failure);
      if (issue.code === undefined) return await reconcile(requestId);
      setError(issue.message);
      return false;
    }
    finally { lock.current = false; setPending(false); }
  }
  async function cancel(id: string) {
    if (client === undefined) return;
    try { remember(await client.cancelRun(id)); }
    catch (failure) { setError(describe(failure).message); }
    finally { poll.current(true).catch(() => setStale(true)); }
  }
  return {
    records,
    selected,
    detail: !expired && detail !== undefined && detail.id === selected && detail.phase === phase ? detail : undefined,
    selectedSummary,
    expired,
    pending,
    select,
    start,
    cancel,
    error,
    unknown: unknown !== undefined,
    check: () => { if (unknown !== undefined) reconcile(unknown).catch(() => setStale(true)); },
    unavailable: stale ? runText.disconnected : undefined,
  };
}

export type RunControls = ReturnType<typeof useRuns>;
