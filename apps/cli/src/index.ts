import { once } from 'node:events';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { startMockListener, UnsupportedServiceError } from '@api-scenario-studio/mock-runtime';
import { authorizeWorkspaceRoot, loadWorkspace } from '@api-scenario-studio/storage';
import type { StorageDiagnostic } from '@api-scenario-studio/storage';

const { stderr, stdout } = process;
const help = `Usage: studio serve <workspace> --service <id>

Start one Workspace v1 service on IPv4 loopback (127.0.0.1).
  <workspace>     Directory containing studio.json
  --service <id>  Service identifier from the workspace
  -h, --help      Show this help

The listener uses the service's configured port. Port 0 lets the OS assign one.
The listening URL is printed to stdout after startup. Press Ctrl+C to stop.
Supports rule predicates, path parameters, JSON and text, delays and response sequences.
`;

function configError(message: string): number {
  stderr.write(`studio: ${message}\n`);
  return 2;
}

function workspaceError(status: string, diagnostics: readonly StorageDiagnostic[]): number {
  stderr.write(`studio: Workspace could not be opened (${status}).\n`);
  for (const entry of diagnostics) {
    const source = 'index' in entry.source ? `${entry.source.kind}[${entry.source.index}]` : entry.source.kind;
    const detail = entry.stage === 'storage' ? entry : entry.diagnostic;
    stderr.write(`  ${source}: ${detail.code} — ${detail.message}\n`);
  }
  if (status === 'internal-error') return 3;
  return 2;
}

async function main(): Promise<number> {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        service: { type: 'string', multiple: true },
      },
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Invalid arguments.';
    return configError(`${detail}\nRun studio --help for usage.`);
  }

  if (args.values.help) {
    stdout.write(help);
    return 0;
  }
  const [command, workspace] = args.positionals;
  const [serviceId] = args.values.service ?? [];
  if (command !== 'serve' || !workspace || args.positionals.length !== 2 ||
      !serviceId || args.values.service?.length !== 1) {
    return configError('Expected studio serve <workspace> --service <id>. Run studio --help for usage.');
  }

  const shutdown = new AbortController();
  const stop = () => { shutdown.abort(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const { signal } = shutdown;
    // The explicit CLI argument authorizes the canonical target of that selection.
    const authorized = await authorizeWorkspaceRoot(workspace, () => true, { signal });
    if (signal.aborted) return 4;
    if (authorized.status !== 'authorized') return workspaceError(authorized.status, authorized.diagnostics);
    const loaded = await loadWorkspace(authorized.root, { signal });
    if (signal.aborted) return 4;
    if (loaded.status !== 'loaded') return workspaceError(loaded.status, loaded.diagnostics);

    const service = loaded.snapshot.getService(serviceId);
    if (service === undefined) return configError(`Unknown service ${JSON.stringify(serviceId)}.`);
    const listener = await startMockListener(service);
    try {
      if (signal.aborted) return 4;
      stdout.write(`${listener.url}\n`);
      await once(signal, 'abort');
      return 0;
    } finally {
      await listener.close();
    }
  } catch (error) {
    if (error instanceof UnsupportedServiceError) return configError(error.message);
    const detail = error instanceof Error ? error.message : 'Unexpected listener error.';
    stderr.write(`studio: HTTP listener failed. ${detail}\n`);
    return 3;
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  }
}

process.exitCode = await main();
