import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const workflowPaths = ['.github/workflows/ci.yml', '.github/workflows/backup.yml', '.github/workflows/uptime.yml', '.github/workflows/native-builds.yml', '.github/workflows/security-isolated.yml', '.github/workflows/update-pr-branches.yml', '.github/workflows/pr-overlap.yml', '.github/workflows/release-apps.yml', '.github/workflows/social-app.yml'];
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

const native = workflows.find(({ path }) => path.endsWith('native-builds.yml'))?.source ?? '';
assert.ok(native.includes('for attempt in 1 2; do'), 'Only one iOS Maestro infrastructure retry permitted');
assert.ok(native.includes('maestro-ios-attempt-${attempt}.xml'), 'Retain attempt-numbered JUnit evidence');
assert.ok(native.includes('maestro-ios-attempt-${attempt}.log'), 'Retain attempt-numbered console evidence');
assert.ok(native.includes('redact_test_password'), 'Redact credentials before uploading Maestro logs');
assert.ok(native.includes('xcrun simctl bootstatus'), 'Transport retry must restart simulator');
assert.ok(native.includes('exit "$test_status"'), 'Real Maestro assertion must remain fatal');
assert.ok(native.includes('A driver crash can also surface only as JUnit "Unknown error"'), 'Retain main PR #595 recovery');
assert.ok(native.includes("grep -Fq '<failure>Unknown error</failure>'"), 'Retry unknown error only with exact JUnit signature');
assert.ok(native.includes('xcTestDriverStatusCheck:'), 'Transport fault must have XCTest log evidence');
assert.ok(native.includes('transport=true'), 'Explicit transport evidence is required');
assert.ok(native.includes('if [ "$attempt" -eq 2 ] || [ "$transport" != true ]; then'), 'One recovery maximum');
assert.ok(!native.includes('scripts/maestro_transport.py'), 'No duplicate Python Maestro classifier');
assert.ok(!native.includes('maestro-ios-first-attempt.xml'), 'No obsolete duplicate evidence path');
// Petrol must open the keyboard-free browse control, not the typing field.
const [maestroSmoke, placeSearch, rideHistory] = await Promise.all([
  readFile(new URL('../mobile/maestro/authenticated-smoke.yaml', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/screens/PlaceSearchBar.tsx', import.meta.url), 'utf8'),
  readFile(new URL('../mobile/src/ride/RecentRides.tsx', import.meta.url), 'utf8'),
]);
const petrolBrowseId = maestroSmoke.match(/id: drawer-petrol[\s\S]*?- assertVisible:\s+id: \^([a-z-]+)\$/)?.[1];
assert.ok(petrolBrowseId && placeSearch.includes(`testID="${petrolBrowseId}"`),
  'Maestro Petrol browse selector must exist on the native search control');
const petrolReturn = maestroSmoke.match(/takeScreenshot: authenticated-petrol([\s\S]*?)# On the iOS simulator a first tap/)?.[1] ?? '';
assert.match(petrolReturn, /tapOn:\n +id: \^place-search-back-to-map\$[\s\S]*?notVisible:\n +id: \^place-search-back-to-map\$[\s\S]*?visible:\n +id: drawer-home/,
  'Petrol smoke must close the sheet before accepting the underlying map');
assert.ok(placeSearch.includes('testID="place-search-back-to-map"'), 'Keep the icon-only search back selector stable');
// A slow iOS host is not a reason to double-tap or skip the actual Menu.
const iosMenu = await readFile(new URL('../mobile/maestro/ios-open-menu.yaml', import.meta.url), 'utf8');
assert.equal((iosMenu.match(/^\s*- tapOn:/gm) ?? []).length, 1, 'iOS Menu gets exactly one tap');
assert.doesNotMatch(iosMenu, /\b(?:optional|retry):/, 'iOS Menu remains required, without tap retries');
assert.match(iosMenu, /- tapOn:\n +id: \^open-menu\$\n +retryTapIfNoChange: false\n(?:#[^\n]*\n)*- extendedWaitUntil:\n +visible:\n +id: \^close-menu\$\n +timeout: 240000\b/,
  'Allow the observed hosted delay, but fail if Menu never opens');

for (const id of ['ride-history-edit-profile', 'ride-history-back-to-menu']) {
  assert.ok(rideHistory.includes(`"${id}"`) && maestroSmoke.includes(`id: ^${id}$`),
    `Keep the unified iOS profile smoke aligned with the native ${id} control`);
}
// A late iOS credential sheet must be checked again during the welcome wait,
// without skipping onboarding or globally relaxing product assertions.
const welcomeGate = maestroSmoke.match(/- runFlow:\n {4}when:\n {6}platform: iOS\n {4}commands:\n {6}- retry:[\s\S]*?(?=\n- runFlow:\n {4}when:\n {6}platform: Android)/)?.[0];
assert.ok(welcomeGate, 'The iOS onboarding wait must have an iOS-only recovery loop');
assert.match(welcomeGate, /maxRetries: 2\n {10}commands:/, 'Bound late credential-sheet recovery');
assert.match(welcomeGate, /visible: '\^Save Password\[\?\]\(,\.\*\)\?\$'\n {16}commands:\n {18}- tapOn: '\^Not Now\(,\.\*\)\?\$'\n {12}- extendedWaitUntil:\n {16}visible:\n {18}id: \^onboarding-get-started\$/,
  'Recheck and dismiss the system prompt before every required welcome assertion');
// The inaccessible Apple Passwords sheet on the map page gets only a
// visually verified disposable-simulator dismissal, not a generic tap.
const mapPasswordFallback = maestroSmoke.match(/# Apple Passwords can obscure[\s\S]*?id: onboarding-map-next\n +timeout: 5000/)?.[0] ?? '';
assert.match(mapPasswordFallback, /notVisible:\n +id: \^onboarding-map-next\$[\s\S]*?assertScreenshot:\n +path: fixtures\/ios-map-save-password\.png\n +thresholdPercentage: 99\.5\n +- tapOn:\n +point: '31%,63%'\n +retryTapIfNoChange: false[\s\S]*?extendedWaitUntil:\n +visible:\n +id: onboarding-map-next/);
assert.doesNotMatch(mapPasswordFallback, /optional: true/);
const passwordSheetReference = await readFile(new URL('../mobile/maestro/fixtures/ios-map-save-password.png', import.meta.url));
assert.equal(passwordSheetReference.readUInt32BE(16), 1206);
assert.equal(passwordSheetReference.readUInt32BE(20), 2622);
// A credential sheet appearing after the location tap must not masquerade
// as completed onboarding. Keep the bounded iOS-only strict Map recovery.
const locationMapGate = maestroSmoke.match(/# On iOS the system Save Password sheet[\s\S]*?(?=# Keep the common strict Map gate)/)?.[0] ?? '';
assert.match(locationMapGate, /platform: iOS\n +commands:\n +- retry:\n +maxRetries: 2/);
assert.match(locationMapGate, /visible: '\^Save Password\[\?\]\(,\.\*\)\?\$'\n +commands:\n +- tapOn: '\^Not Now\(,\.\*\)\?\$'[\s\S]*?id: \^drawer-home\$\n +timeout: 30000/);
assert.match(locationMapGate, /- assertNotVisible: '\^Save Password\[\?\]\(,\.\*\)\?\$'\n +- assertNotVisible:\n +id: \^onboarding-location-title\$/);
assert.doesNotMatch(locationMapGate, /optional: true|tapOn:\n|id: onboarding-continue/);
// The retired Pages origin must not be republished, even by a renamed workflow.
const workflowDirectory = new URL('../.github/workflows/', import.meta.url);
for (const filename of await readdir(workflowDirectory)) {
  if (!/\.ya?ml$/i.test(filename)) continue;
  assert.doesNotMatch(filename, /^pages\.ya?ml$/i, 'Retired Pages workflow must stay removed');
  const content = await readFile(new URL(filename, workflowDirectory), 'utf8');
  assert.doesNotMatch(content, /actions\/(?:configure-pages|upload-pages-artifact|deploy-pages)@|\bpages\s*:\s*write\b/i,
    `${filename}: retired GitHub Pages publication is not permitted`);
}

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

// External geodata research is intentionally not part of ordinary CI.
const ci = workflows.find(({path}) => path.endsWith('/ci.yml'))?.source ?? '';
const graph = ci.slice(ci.indexOf('  maps-london-graph:'),ci.indexOf('\n  verify:'));
assert.match(graph,/workflow_dispatch/);
assert.match(graph,/inputs\.maps_research == true/);
assert.doesNotMatch(graph,/pull_request|restore-keys|continue-on-error/);
assert.match(graph,/actions\/cache\/restore@/);
assert.match(graph,/actions\/cache\/save@/);
assert.match(graph,/--prepare-data/);
assert.match(graph,/hashFiles\('map-lab\/london-dataset-pin\.json'\)/);
assert.match(ci,/needs: \[checks, private-mls, private-mls-apple, native-bundles, visual\]/);

// The staged cryptographic core must be checked on every ordinary CI run.
const mls = ci.slice(ci.indexOf('  private-mls:'),ci.indexOf('\n  private-mls-apple:'));
assert.match(mls, /persist-credentials: false/);
assert.doesNotMatch(mls, /continue-on-error|\|\| true|\bsecrets\.|eas build/);
for (const lock of ['mobile/native-private-mls/Cargo.lock','mobile/native-private-mls/sqlcipher-source/Cargo.lock','mobile/native-private-mls-ffi/Cargo.lock']) {
  assert.ok(mls.includes(lock), 'Missing private MLS security audit: ' + lock);
}
assert.match(mls, /bash scripts\/test-private-mls-host\.sh/);
assert.match(mls, /tests\/privateDeviceKeyPackages\.test\.ts/);

assert.match(mls, /debug\/examples\/synthetic_fixture_with_seed/);
const appleMls = ci.slice(ci.indexOf('  private-mls-apple:'),ci.indexOf('\n  native-bundles:'));
assert.match(appleMls, /needs: private-mls/);
assert.match(appleMls, /runs-on: macos-26/);
assert.match(appleMls, /bash scripts\/test-private-mls-apple\.sh/);
assert.match(appleMls, /simctl create/);
assert.match(appleMls, /simctl delete/);
assert.doesNotMatch(appleMls, /continue-on-error|\bsecrets\.|eas build/);
