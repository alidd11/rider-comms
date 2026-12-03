import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const workflowPaths = ['.github/workflows/ci.yml', '.github/workflows/pages.yml', '.github/workflows/backup.yml', '.github/workflows/uptime.yml', '.github/workflows/native-builds.yml', '.github/workflows/security-isolated.yml', '.github/workflows/update-pr-branches.yml', '.github/workflows/pr-overlap.yml', '.github/workflows/release-apps.yml', '.github/workflows/social-app.yml'];
// The uptime check only runs curl and gh, so it uses no external actions.
// Keeping PR branches current only runs gh.
const actionFreeWorkflows = new Set(['.github/workflows/uptime.yml', '.github/workflows/update-pr-branches.yml']);
const workflows = await Promise.all(workflowPaths.map(async (path) => ({
  path,
  source: await readFile(new URL(`../${path}`, import.meta.url), 'utf8'),
})));

for (const { path, source } of workflows) {
  const uses = [...source.matchAll(/uses:\s*([^@\s]+)@([^\s#]+)/g)];
  assert.ok(uses.length > 0 || actionFreeWorkflows.has(path), `${path} must declare its external actions`);
  for (const [, action, ref] of uses) {
    assert.match(ref, /^[a-f0-9]{40}$/, `${path}: ${action} must be pinned to an immutable commit SHA`);
  }
}

const pages = workflows.find(({ path }) => path.endsWith('pages.yml'))?.source ?? '';
assert.match(pages, /- run: npm ci(?:\n|$)/, 'Pages deployment must install the exact lockfile with npm ci');
assert.doesNotMatch(pages, /- run: npm install(?:\n|$)/, 'Pages deployment must not mutate dependency resolution');

console.log('Workflow action pins and deterministic installs valid');

// CI infrastructure rules (see CLAUDE.md, "CI and other agents").
const source = (name) => workflows.find(({ path }) => path.endsWith(name))?.source ?? '';
// Commits pushed with the workflow token need a maintainer's approval before
// PR workflows run on them, and moving branches under working agents breaks
// their next push. The branch check only reads and comments.
const branchCheck = source('update-pr-branches.yml').split('\n').filter((line) => !line.trim().startsWith('#')).join('\n');
assert.doesNotMatch(branchCheck, /\/update-branch\b|git push|gh workflow run/, 'the PR branch check must not push to PR branches or start other workflows');
assert.doesNotMatch(branchCheck, /contents:\s*write|actions:\s*write/, 'the PR branch check needs only read access to code');
// Activity on one PR must not cancel another PR's overlap check.
assert.match(source('pr-overlap.yml'), /group: pr-overlap-\$\{\{ github\.event\.pull_request\.number/, 'pr-overlap needs one concurrency group per PR');
// A newer push to a PR may cancel its older run; a merge to main never does.
for (const name of ['ci.yml', 'security-isolated.yml', 'social-app.yml']) {
  assert.match(source(name), /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/, `${name}: runs on main must never be cancelled`);
}
console.log('CI concurrency and PR branch rules valid');

// Keep the Railway cron workspace independent between invocations. A fixed
// directory caused real production backup failures on alternating days.
const cron = await readFile(new URL('../ops/backup/run.sh', import.meta.url), 'utf8');
assert.ok(cron.includes('scratch="$(mktemp -d'), 'backup cron needs a unique scratch cluster');
assert.ok(cron.includes('workdir="$(mktemp -d'), 'backup cron needs a unique private staging directory');
assert.ok(cron.includes('trap cleanup EXIT'), 'backup cron must clean up after failure and success');
assert.ok(cron.includes('rm -rf -- "$scratch"'), 'backup cron must remove the restored database');
assert.ok(cron.includes('rm -rf -- "$workdir"'), 'backup cron must remove temporary dump artifacts');
assert.ok(!cron.includes('scratch=/tmp/verify-pg'), 'backup cron must never reuse fixed scratch cluster');
