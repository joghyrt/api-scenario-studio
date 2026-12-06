import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { startControlServer } from '@api-scenario-studio/control-server';
import { runScenario, startMockListener, UnsupportedServiceError } from '@api-scenario-studio/mock-runtime';
import type { ScenarioResult } from '@api-scenario-studio/mock-runtime';
import { authorizeWorkspaceRoot, loadWorkspace } from '@api-scenario-studio/storage';
import type { StorageDiagnostic } from '@api-scenario-studio/storage';

const { stderr, stdout } = process;
const help = `Usage: studio serve <workspace> --service <id>
       studio run <workspace> --scenario <id> [replay options]
       studio ui <workspace>

Start one Workspace v1 service on IPv4 loopback (127.0.0.1).
  <workspace>     Directory containing studio.json
  --service <id>  Service identifier from the workspace
  --scenario <id> Scenario identifier from the workspace
  --seed <uint32>                   Override the manifest seed (built-in 0)
  --logical-start <UTC timestamp>    Override logical time (built-in 1970-01-01T00:00:00.000Z)
  --expected-revision <sha256>       Require the pinned workspace revision
  --expected-execution-version <n>   Require the execution semantics version
  -h, --help      Show this help

The listener uses the service's configured port. Port 0 lets the OS assign one.
The listening URL is printed to stdout after startup. Press Ctrl+C to stop.
Supports rule predicates, path parameters, JSON and text, delays and response sequences.
The run command executes a scenario over loopback and prints one versioned JSON result.
The ui command prints a one-time Studio launch URL. Open it in your browser.
`;

const scenarioExitCode: Record<ScenarioResult['status'], number> = {
  passed: 0, assertion_failed: 1, capture_failed: 1, request_render_failed: 1, invalid: 2,
  infrastructure_error: 3, cancelled: 4, timed_out: 5,
};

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
        scenario: { type: 'string', multiple: true },
        seed: { type: 'string', multiple: true },
        'logical-start': { type: 'string', multiple: true },
        'expected-revision': { type: 'string', multiple: true },
        'expected-execution-version': { type: 'string', multiple: true },
      },
    });
  } catch {
    return configError('Invalid arguments. Run studio --help for usage.');
  }

  const [command, workspace] = args.positionals;
  const seedOption = args.values.seed;
  const timeOption = args.values['logical-start'];
  const revisionOption = args.values['expected-revision'];
  const versionOption = args.values['expected-execution-version'];
  const replayOptions = [seedOption, timeOption, revisionOption, versionOption].filter((values) => values !== undefined);
  if ((command !== 'run' && replayOptions.length > 0) || replayOptions.some((values) => values.length !== 1)) {
    return configError('Replay options are available once each on studio run.');
  }
  const seed = seedOption?.[0];
  const logicalStart = timeOption?.[0];
  const expectedRevision = revisionOption?.[0];
  const expectedExecutionVersion = versionOption?.[0];
  if ((seed !== undefined && !/^(?:0|[1-9][0-9]*)$/.test(seed)) ||
      (expectedExecutionVersion !== undefined && !/^[1-9][0-9]*$/.test(expectedExecutionVersion)) ||
      (logicalStart !== undefined && logicalStart === '') || (expectedRevision !== undefined && expectedRevision === '')) {
    return configError('Invalid replay options. Run studio --help for usage.');
  }
  if (args.values.help) {
    stdout.write(help);
    return 0;
  }
  const [serviceId] = args.values.service ?? [];
  const [scenarioId] = args.values.scenario ?? [];
  const serve = command === 'serve' && serviceId && args.values.service?.length === 1 && args.values.scenario === undefined;
  const run = command === 'run' && scenarioId && args.values.scenario?.length === 1 && args.values.service === undefined;
  const ui = command === 'ui' && args.values.service === undefined && args.values.scenario === undefined;
  if (!workspace || args.positionals.length !== 2 || !(serve || run || ui)) {
    return configError('Expected studio serve <workspace> --service <id>, studio run <workspace> --scenario <id> or studio ui <workspace>. Run studio --help for usage.');
  }

  const shutdown = new AbortController();
  const stop = () => { shutdown.abort(); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const { signal } = shutdown;
    if (ui) {
      const asset = (path: string) => readFile(new URL(`./studio/${path}`, import.meta.url), 'utf8');
      const [html, javascript, stylesheet, licenses] = await Promise.all([
        asset('index.html'), asset('assets/studio.js'), asset('assets/studio.css'), asset('third-party-licenses.txt'),
      ]);
      const control = await startControlServer(workspace, { html, javascript, stylesheet, licenses });
      try {
        if (signal.aborted) return 4;
        stdout.write(`${control.launchUrl}\n`);
        await once(signal, 'abort');
        return 0;
      } finally {
        await control.close();
      }
    }
    // The explicit CLI argument authorizes the canonical target of that selection.
    const authorized = await authorizeWorkspaceRoot(workspace, () => true, { signal });
    if (signal.aborted) return 4;
    if (authorized.status !== 'authorized') return workspaceError(authorized.status, authorized.diagnostics);
    const loaded = await loadWorkspace(authorized.root, { signal });
    if (signal.aborted) return 4;
    if (loaded.status !== 'loaded') return workspaceError(loaded.status, loaded.diagnostics);

    if (run && scenarioId !== undefined) {
      const result = await runScenario(loaded.snapshot, scenarioId, {
        signal,
        ...(seed === undefined ? {} : { seed: Number(seed) }),
        ...(logicalStart === undefined ? {} : { logicalStart }),
        ...(expectedRevision === undefined ? {} : { expectedRevision }),
        ...(expectedExecutionVersion === undefined ? {} : { expectedExecutionVersion: Number(expectedExecutionVersion) }),
      });
      stdout.write(`${JSON.stringify(result)}\n`);
      return scenarioExitCode[result.status];
    }

    if (serviceId === undefined || loaded.snapshot.getService(serviceId) === undefined) {
      return configError(`Unknown service ${JSON.stringify(serviceId)}.`);
    }
    const listener = await startMockListener(loaded.snapshot, serviceId);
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
