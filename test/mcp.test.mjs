import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import YAML from 'yaml';

const manifest = YAML.parse(readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8'));
const modules = manifest.modules;
const actions = Object.fromEntries(modules.action.map((a) => [a.key, a]));
const functions = Object.fromEntries(modules.function.map((f) => [f.key, f]));
const mcp = modules['rovo:mcp'][0];

// --- manifest wiring -------------------------------------------------------
test('rovo:mcp exposes exactly the three read-only tools', () => {
  assert.equal(modules['rovo:mcp'].length, 1);
  assert.deepEqual([...mcp.tools].sort(), ['find-similar-issues', 'get-customer-evidence', 'prepare-call-brief']);
});

test('every MCP tool maps to a GET action whose function and handler exist', async () => {
  for (const tool of mcp.tools) {
    const action = actions[tool];
    assert.ok(action, `${tool}: action missing`);
    assert.equal(action.actionVerb, 'GET', `${tool} must be read-only`);
    assert.ok(action.description, `${tool}: needs a description for external agents`);
    const fn = functions[action.function];
    assert.ok(fn, `${tool}: function ${action.function} not declared`);
    const [file, exported] = fn.handler.split('.');
    const mod = await import(`../src/${file}.js`);
    assert.equal(typeof mod[exported], 'function', `${tool}: ${fn.handler} not exported`);
  }
});

test('no write action is exposed through MCP', () => {
  for (const tool of mcp.tools) assert.notEqual(actions[tool].actionVerb, 'CREATE');
  for (const tool of mcp.tools) assert.notEqual(actions[tool].actionVerb, 'UPDATE');
});

// --- tool behavior ---------------------------------------------------------
const jsonRes = (data) => ({ ok: true, status: 200, json: async () => data });

test('find-similar-issues returns matches and strips JQL-breaking characters', async () => {
  const seen = [];
  globalThis.__fakeJira = {
    async requestJira(path) {
      seen.push(path);
      return jsonRes({ issues: [{ key: 'CC-1', fields: { summary: 'SSO', status: { name: 'To Do' }, parent: { key: 'CC-9' } } },
                                { key: 'CC-9', fields: { summary: 'Epic', status: { name: 'To Do' } } }] });
    },
  };
  const { findSimilarIssues } = await import('../src/index.js');
  const out = await findSimilarIssues({ keywords: 'sso" OR project = X \\' });
  assert.deepEqual(out.matches.map((m) => [m.key, m.epic]), [['CC-1', 'CC-9'], ['CC-9', null]]);
  assert.ok(seen.every((p) => /text ~ "[a-z]+" AND labels = "call-context"/.test(p)), 'each query holds one clean word');
  assert.ok(!seen.some((p) => p.includes('OR project')), 'injected JQL must not survive');
});

test('find-similar-issues searches each word so a different phrasing still finds the issue', async () => {
  const issues = {
    sso: [{ key: 'CC-5', fields: { summary: 'SAML SSO via Okta required', status: { name: 'To Do' }, parent: { key: 'CC-4' } } },
          { key: 'CC-9', fields: { summary: 'Azure AD SSO Integration', status: { name: 'To Do' }, parent: { key: 'CC-8' } } }],
    azure: [{ key: 'CC-9', fields: { summary: 'Azure AD SSO Integration', status: { name: 'To Do' }, parent: { key: 'CC-8' } } }],
  };
  globalThis.__fakeJira = {
    async requestJira(path) {
      const word = decodeURIComponent(path).match(/text ~ "([^"]*)"/)[1];
      return jsonRes({ issues: issues[word] || [] });
    },
  };
  const { findSimilarIssues } = await import('../src/index.js');
  const out = await findSimilarIssues({ keywords: 'Azure AD SSO' });
  const keys = out.matches.map((m) => m.key);
  assert.ok(keys.includes('CC-5'), 'the older SSO issue must be found through the single word');
  assert.equal(new Set(keys).size, keys.length, 'no issue is listed twice');
  assert.equal(keys[0], 'CC-9', 'the issue matching more words comes first');
});

test('get-customer-evidence aggregates accounts, calls and revenue', async () => {
  globalThis.__fakeJira = {
    async requestJira(path) {
      if (path.includes('/properties/')) {
        return jsonRes({ value: { records: [
          { customer: 'Acme Corp', arr: 240000 }, { customer: 'Northstar Logistics', arr: 480000 } ] } });
      }
      return jsonRes({ issues: [{ key: 'CC-1', fields: { summary: 'SSO', status: { name: 'Done' } } }] });
    },
  };
  const { getCustomerEvidence } = await import('../src/insights.js');
  const out = await getCustomerEvidence({ topic: 'single sign-on' });
  assert.equal(out.results.length, 1);
  assert.deepEqual(
    { a: out.results[0].accounts, c: out.results[0].calls, r: out.results[0].annualRevenueAtStake },
    { a: 2, c: 2, r: 720000 });
});

test('get-customer-evidence returns an empty result set when nothing matches', async () => {
  globalThis.__fakeJira = { requestJira: async () => jsonRes({ issues: [] }) };
  const { getCustomerEvidence } = await import('../src/insights.js');
  assert.deepEqual((await getCustomerEvidence({ topic: 'zzz' })).results, []);
});

test('prepare-call-brief splits open vs shipped requests for an account', async () => {
  globalThis.__fakeJira = {
    async requestJira(path) {
      if (path.includes('/properties/')) return jsonRes({ value: { records: [{ customer: 'Acme Corp', arr: 240000, quote: 'need SSO' }] } });
      if (path.includes('labels%20%3D') || path.includes('labels = "call-context" AND parent')) return jsonRes({ issues: [{ key: 'CC-1' }, { key: 'CC-2' }] });
      if (path.includes('key in (')) return jsonRes({ issues: [
        { key: 'CC-1', fields: { summary: 'SSO', status: { name: 'Done' }, priority: { name: 'High' } } },
        { key: 'CC-2', fields: { summary: 'Audit log', status: { name: 'To Do' } } } ] });
      return jsonRes({ issues: [] });
    },
  };
  const { prepareCallBrief } = await import('../src/insights.js');
  const out = await prepareCallBrief({ customer: 'acme' });
  assert.equal(out.account.name, 'Acme Corp');
  assert.deepEqual(out.shippedSinceTheyAsked.map((r) => r.issueKey), ['CC-1']);
  assert.deepEqual(out.openRequests.map((r) => r.issueKey), ['CC-2']);
  assert.equal(out.openRequests[0].priority, 'Not set');
});

// --- app.rovo metadata (required for rovo:mcp apps) ------------------------
test('app.rovo metadata is present and within Atlassian limits', () => {
  const rovo = manifest.app.rovo;
  assert.ok(rovo, 'app.rovo is required when the app defines rovo:mcp');
  assert.ok(rovo.tag && rovo.tag.length <= 8, 'tag must be 1-8 characters');
  assert.ok(rovo.description && rovo.description.length <= 100, 'description must be 1-100 characters');
  assert.ok(Array.isArray(rovo.keywords) && rovo.keywords.length > 0, 'keywords required');
  assert.ok(rovo.keywords.join('').length <= 50, 'combined keyword length must be <= 50');
});
