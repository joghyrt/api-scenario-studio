
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readJson, sha256 } from './files.mjs';
import { run } from './process.mjs';

export const repository = 'joghyrt/api-scenario-studio';
export const sourceRef = 'refs/heads/main';
export const candidateWorkflow = '.github/workflows/release-candidate.yml';
export const candidateReceiptNotice = 'M6.1d canonical receipt SHA-256 v1';
export const candidateReceiptBytes = 16_384;
export const packageIdentity = Object.freeze({ name: 'api-scenario-studio', version: '0.1.0' });
export const pinnedToolchain = Object.freeze({ node: '22.21.0', npm: '10.9.4' });
const foundation = '.github/workflows/ci.yml';
const foundationBlob = '989f2c58ecdb310bde529b8ca89f25aaa46f261d';
const githubActionsApp = 15368;
const maintainer = 'joghyrt';
const maintainerId = 26901105;
const api = 'https://api.github.com/repos/' + repository + '/';
const canonicalJob = 'Verify canonical Ubuntu builds';
const canonicalSteps = [
  'Admit the exact source and verify the toolchain', 'Install and verify the locked project',
  'Build twice and emit restricted evidence', 'Verify tracked files',
];
export const foundationCheckNames = Object.freeze([
  'Dependency audit and development SBOM', 'Model on Node.js 22.21.0',
  'Verify (macos-15)', 'Verify (ubuntu-24.04)', 'Verify (windows-2025)',
]);
const isGitSha = (value) => typeof value === 'string' && /^[a-f0-9]{40}$/u.test(value);
export const isSha256 = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const sorted = (values) => [...values].sort();

export function checkoutIdentity(root) {
  const git = (args) => run('git', args, { cwd: root });
  assert.equal(git(['status', '--porcelain', '--untracked-files=normal']), '', 'Candidate source must be a clean checkout');
  const commit = git(['rev-parse', 'HEAD']);
  const tree = git(['rev-parse', 'HEAD^{tree}']);
  const workflowBlob = git(['rev-parse', 'HEAD:' + candidateWorkflow]);
  assert.ok([commit, tree, workflowBlob].every(isGitSha), 'Unexpected Git identity');
  assert.equal(git(['rev-parse', 'HEAD:' + foundation]), foundationBlob, 'Foundation workflow differs from the reviewed definition');
  const { name, version } = readJson(join(root, 'package.json'));
  assert.deepEqual({ name, version }, packageIdentity, 'Package identity differs from the approved version');
  return { commit, tree, workflowBlob };
}

export function validateDispatch(env, source) {
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_REPOSITORY, repository);
  assert.equal(env.GITHUB_REF, sourceRef);
  assert.equal(env.GITHUB_WORKFLOW_REF, repository + '/' + candidateWorkflow + '@' + sourceRef);
  assert.equal(env.GITHUB_ACTOR, maintainer, 'Dispatch requires the maintainer identity');
  assert.equal(env.GITHUB_ACTOR_ID, String(maintainerId), 'Dispatch requires the reviewed maintainer account');
  assert.equal(env.GITHUB_TRIGGERING_ACTOR, maintainer, 'Rerun requires the maintainer identity');
  assert.ok(isGitSha(env.CANDIDATE_COMMIT) && isGitSha(env.CANDIDATE_TREE), 'Expected full lowercase commit and tree IDs');
  assert.equal(env.CANDIDATE_COMMIT, source.commit);
  assert.equal(env.CANDIDATE_TREE, source.tree);
  assert.equal(env.CANDIDATE_VERSION, packageIdentity.version);
  assert.equal(env.GITHUB_SHA, source.commit);
  assert.equal(env.GITHUB_WORKFLOW_SHA, source.commit);
  const runId = Number(env.GITHUB_RUN_ID);
  const attempt = Number(env.GITHUB_RUN_ATTEMPT);
  assert.ok(positive(runId) && positive(attempt));
  return { repository, path: candidateWorkflow, ref: sourceRef, commit: source.commit, blob: source.workflowBlob, runId, attempt };
}

export function maintenanceApproval(policy) {
  assert.equal(policy.version, 1, 'Expected version 1 candidate admission policy');
  assert.ok(policy.maintenance, 'M61B-R06 is pending independent acceptance');
  const { review, mergeCommit } = policy.maintenance;
  assert.ok(review === 24 && isGitSha(mergeCommit), 'Invalid maintained M61B-R06 acceptance record');
  return { review, mergeCommit };
}

export function verifyFoundationSelection(branch, workflow, runs, commit) {
  assert.ok(branch.protected === true && branch.name === 'main' && branch.commit.sha === commit,
    'Candidate must identify the current protected main ref');
  const protection = branch.protection?.required_status_checks?.checks ?? [];
  assert.deepEqual(sorted(protection.map(({ context }) => context)), foundationCheckNames, 'Unexpected required status checks');
  assert.ok(protection.every(({ app_id: id }) => id === githubActionsApp), 'Required checks must come from GitHub Actions');
  assert.ok(positive(workflow.id) && workflow.path === foundation && workflow.name === 'Foundation CI' && workflow.state === 'active',
    'Unexpected Foundation workflow identity');
  assert.ok(runs.total_count === 1 && runs.workflow_runs.length === 1, 'Expected one source-bound Foundation push run');
  const [selected] = runs.workflow_runs;
  assert.equal(selected.head_sha, commit);
  assert.equal(selected.head_branch, 'main');
  assert.equal(selected.event, 'push');
  assert.equal(selected.path, foundation);
  assert.equal(selected.workflow_id, workflow.id);
  assert.equal(selected.status, 'completed');
  assert.equal(selected.conclusion, 'success');
  assert.ok(positive(selected.id) && positive(selected.run_attempt), 'Missing Foundation run identity');
  return selected;
}

function requireAttemptExecution(runEvidence, job) {
  const attemptStarted = Date.parse(runEvidence.run_started_at);
  const jobStarted = Date.parse(job.started_at);
  const jobCompleted = Date.parse(job.completed_at);
  assert.ok(Number.isFinite(attemptStarted) && jobStarted >= attemptStarted && jobCompleted >= jobStarted,
    'Job did not execute during this workflow attempt. A complete rerun is required.');
}

export function verifyFoundationJobs(runEvidence, entries) {
  assert.equal(entries.total_count, foundationCheckNames.length, 'Candidate admission requires a complete Foundation rerun');
  assert.deepEqual(sorted(entries.jobs.map(({ name }) => name)), foundationCheckNames, 'Unexpected Foundation job set');
  assert.equal(new Set(entries.jobs.map(({ id }) => id)).size, foundationCheckNames.length, 'Duplicate Foundation job ID');
  for (const job of entries.jobs) {
    assert.equal(job.run_id, runEvidence.id);
    assert.equal(job.head_sha, runEvidence.head_sha);
    assert.equal(job.run_attempt, runEvidence.run_attempt, 'Candidate admission requires every Foundation job in the current attempt');
    assert.equal(job.status, 'completed');
    assert.equal(job.conclusion, 'success');
    assert.ok(positive(job.id));
    requireAttemptExecution(runEvidence, job);
  }
  return { runId: runEvidence.id, attempt: runEvidence.run_attempt,
    jobs: entries.jobs.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name < b.name ? -1 : 1) };
}

async function githubGet(path, token) {
  const response = await fetch(api + path, {
    headers: { ...(token && { Authorization: 'Bearer ' + token }),
      Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(10_000), redirect: 'error',
  });
  assert.ok(response.ok && response.body, 'GitHub evidence could not be read');
  let json = '';
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    assert.ok(json.length + chunk.length <= 2 * 1024 ** 2, 'GitHub evidence exceeded its budget');
    json += chunk;
  }
  return JSON.parse(json);
}

export async function verifyHostedCandidateRun(source, workflow, receiptBytes, get = githubGet) {
  const { runId, attempt } = workflow;
  assert.ok(positive(runId) && positive(attempt) && [source.commit, source.tree, source.workflowBlob].every(isGitSha));
  assert.deepEqual([workflow.repository, workflow.path, workflow.ref, workflow.commit, workflow.blob],
    [repository, candidateWorkflow, sourceRef, source.commit, source.workflowBlob], 'Unexpected canonical receipt workflow identity');
  assert.ok(receiptBytes.length > 0 && receiptBytes.length <= candidateReceiptBytes, 'Canonical receipt exceeded its budget');
  const attemptPath = 'actions/runs/' + runId + '/attempts/' + attempt;
  const [definition, run, commit, entries] = await Promise.all([
    get('actions/workflows/release-candidate.yml'), get(attemptPath),
    get('commits/' + source.commit), get(attemptPath + '/jobs?per_page=10'),
  ]);
  assert.ok(positive(definition.id) && definition.path === candidateWorkflow && definition.name === 'Restricted release candidate');
  assert.deepEqual([run.id, run.run_attempt, run.workflow_id, run.head_sha, run.head_branch, run.event, run.path,
    run.repository.full_name, run.head_repository.full_name, run.status, run.conclusion],
  [runId, attempt, definition.id, source.commit, 'main', 'workflow_dispatch', candidateWorkflow,
    repository, repository, 'completed', 'success'], 'GitHub did not confirm the exact successful candidate build');
  assert.ok([run.actor, run.triggering_actor].every(({ id, login }) => id === maintainerId && login === maintainer),
    'GitHub did not confirm the maintainer dispatch and attempt');
  assert.deepEqual([commit.sha, commit.commit.tree.sha], [source.commit, source.tree], 'Hosted source identity differs from the checkout');
  assert.ok(entries.total_count === 1 && entries.jobs.length === 1, 'Expected one canonical build job for this attempt');
  const [job] = entries.jobs;
  assert.deepEqual([job.name, job.run_id, job.run_attempt, job.head_sha, job.status, job.conclusion],
    [canonicalJob, runId, attempt, source.commit, 'completed', 'success'], 'Canonical build job did not complete successfully');
  requireAttemptExecution(run, job);
  const executed = job.steps.filter(({ name }) => canonicalSteps.includes(name));
  assert.deepEqual(executed.map(({ name }) => name), canonicalSteps, 'Canonical build steps are missing or duplicated');
  assert.ok(executed.every(({ status, conclusion }) => status === 'completed' && conclusion === 'success'),
    'Canonical build steps did not complete successfully');
  assert.ok(positive(job.id) && job.check_run_url === api + 'check-runs/' + job.id && positive(run.check_suite_id));
  const checkPath = 'check-runs/' + job.id;
  const [check, annotations] = await Promise.all([get(checkPath), get(checkPath + '/annotations?per_page=100')]);
  assert.deepEqual([check.id, check.app.id, check.head_sha, check.check_suite.id, check.name, check.status, check.conclusion],
    [job.id, githubActionsApp, source.commit, run.check_suite_id, canonicalJob, 'completed', 'success']);
  assert.ok(Array.isArray(annotations) && annotations.length < 100
    && check.output.annotations_count === annotations.length, 'Incomplete canonical check annotations');
  const notices = annotations.filter(({ title }) => title === candidateReceiptNotice);
  assert.equal(notices.length, 1, 'Expected one canonical receipt notice');
  const [notice] = notices;
  assert.deepEqual([notice.annotation_level, notice.path, notice.start_line, notice.message],
    ['notice', candidateWorkflow, 1, sha256(receiptBytes)], 'Canonical receipt digest differs from the hosted check');
}

export async function admitCandidate(root, env, source) {
  const workflow = validateDispatch(env, source);
  const maintenance = maintenanceApproval(readJson(join(root, 'scripts/release/candidate-policy.json')));
  const token = env.CANDIDATE_READ_TOKEN;
  assert.ok(token, 'Read-only Actions token is required');
  const get = (path) => githubGet(path, token);
  const [branch, definition, runs, review, commit] = await Promise.all([
    get('branches/main'), get('actions/workflows/ci.yml'),
    get('actions/workflows/ci.yml/runs?branch=main&event=push&head_sha=' + source.commit + '&per_page=10'),
    get('pulls/' + maintenance.review), get('commits/' + source.commit),
  ]);
  assert.equal(commit.commit.tree.sha, source.tree, 'GitHub commit tree differs from the checkout');
  assert.ok(review.number === maintenance.review && review.merged === true && review.base.repo.full_name === repository
    && review.head.repo.full_name === repository && review.base.ref === 'main' && review.head.ref === 'fix/installer-qualification-diagnostics'
    && review.merge_commit_sha === maintenance.mergeCommit, 'Maintenance acceptance identity differs from the merged review');
  run('git', ['merge-base', '--is-ancestor', maintenance.mergeCommit, source.commit], { cwd: root });
  const selected = verifyFoundationSelection(branch, definition, runs, source.commit);
  const attemptPath = 'actions/runs/' + selected.id + '/attempts/' + selected.run_attempt;
  const [attempt, jobs] = await Promise.all([get(attemptPath), get(attemptPath + '/jobs?per_page=10')]);
  assert.deepEqual([attempt.id, attempt.run_attempt, attempt.head_sha, attempt.workflow_id, attempt.status, attempt.conclusion],
    [selected.id, selected.run_attempt, source.commit, definition.id, 'completed', 'success']);
  const foundation = verifyFoundationJobs(attempt, jobs);
  const current = await get('actions/runs/' + selected.id);
  assert.deepEqual([current.id, current.head_sha, current.run_attempt, current.status, current.conclusion],
    [selected.id, source.commit, selected.run_attempt, 'completed', 'success'], 'Foundation attempt was superseded during admission');
  return { source, workflow, maintenance, foundation };
}
