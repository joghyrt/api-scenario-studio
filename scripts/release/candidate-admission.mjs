
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readJson } from './files.mjs';
import { run } from './process.mjs';

export const repository = 'joghyrt/api-scenario-studio';
export const sourceRef = 'refs/heads/main';
export const candidateWorkflow = '.github/workflows/release-candidate.yml';
export const packageIdentity = Object.freeze({ name: 'api-scenario-studio', version: '0.1.0' });
export const pinnedToolchain = Object.freeze({ node: '22.21.0', npm: '10.9.4' });
const foundation = '.github/workflows/ci.yml';
const foundationBlob = '989f2c58ecdb310bde529b8ca89f25aaa46f261d';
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
  assert.equal(env.GITHUB_ACTOR, 'joghyrt', 'Dispatch requires the maintainer identity');
  assert.equal(env.GITHUB_TRIGGERING_ACTOR, 'joghyrt', 'Rerun requires the maintainer identity');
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
  assert.ok(positive(review) && isGitSha(mergeCommit), 'Invalid maintained M61B-R06 acceptance record');
  return { review, mergeCommit };
}

export function verifyFoundationSelection(branch, workflow, runs, commit) {
  assert.ok(branch.protected === true && branch.name === 'main' && branch.commit.sha === commit,
    'Candidate must identify the current protected main ref');
  const protection = branch.protection?.required_status_checks?.checks ?? [];
  assert.deepEqual(sorted(protection.map(({ context }) => context)), foundationCheckNames, 'Unexpected required status checks');
  assert.ok(protection.every(({ app_id: id }) => id === 15368), 'Required checks must come from GitHub Actions');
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

export function verifyFoundationJobs(runEvidence, entries) {
  assert.equal(entries.total_count, foundationCheckNames.length);
  assert.deepEqual(sorted(entries.jobs.map(({ name }) => name)), foundationCheckNames, 'Unexpected Foundation job set');
  for (const job of entries.jobs) {
    assert.equal(job.run_id, runEvidence.id);
    assert.equal(job.head_sha, runEvidence.head_sha);
    assert.equal(job.run_attempt, runEvidence.run_attempt);
    assert.equal(job.status, 'completed');
    assert.equal(job.conclusion, 'success');
    assert.ok(positive(job.id));
  }
  return { runId: runEvidence.id, attempt: runEvidence.run_attempt,
    jobs: entries.jobs.map(({ id, name }) => ({ id, name })).sort((a, b) => a.name < b.name ? -1 : 1) };
}

async function githubGet(path, token) {
  const response = await fetch('https://api.github.com/repos/' + repository + '/' + path, {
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

export async function verifyHostedCandidateRun(workflow) {
  const { runId, attempt, commit } = workflow;
  assert.ok(positive(runId) && positive(attempt) && isGitSha(commit));
  const run = await githubGet('actions/runs/' + runId + '/attempts/' + attempt);
  assert.deepEqual([run.id, run.run_attempt, run.head_sha, run.head_branch, run.event, run.path,
    run.head_repository.full_name, run.status, run.conclusion],
  [runId, attempt, commit, 'main', 'workflow_dispatch', candidateWorkflow, repository, 'completed', 'success'],
  'GitHub did not confirm the exact successful candidate build');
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
  assert.ok(review.merged === true && review.base.ref === 'main' && review.head.ref === 'fix/installer-qualification-diagnostics'
    && review.merge_commit_sha === maintenance.mergeCommit, 'Maintenance acceptance identity differs from the merged review');
  run('git', ['merge-base', '--is-ancestor', maintenance.mergeCommit, source.commit], { cwd: root });
  const selected = verifyFoundationSelection(branch, definition, runs, source.commit);
  const jobs = await get('actions/runs/' + selected.id + '/jobs?filter=latest&per_page=10');
  return { source, workflow, maintenance, foundation: verifyFoundationJobs(selected, jobs) };
}
