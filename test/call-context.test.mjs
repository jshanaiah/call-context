import test from 'node:test';
import assert from 'node:assert/strict';

const { lookupAccount, accountKey } = await import('../src/accounts.js');
const { summarise, recordEvidence } = await import('../src/evidence.js');
const { onCallCompleted } = await import('../src/pipeline.js');
const { escapeHtml, issueLink } = await import('../src/index.js');
const { fetchGongTranscript } = await import('../src/gong.js');
const { pushed } = await import('./stubs/events.mjs');

// --- accounts --------------------------------------------------------------
test('lookupAccount matches case-insensitively and by substring', () => {
  assert.equal(lookupAccount('acme corp').name, 'Acme Corp');
  assert.equal(lookupAccount('Acme Corp Inc.').name, 'Acme Corp');
});

test('lookupAccount returns a zero-value placeholder for unknown or empty input', () => {
  assert.deepEqual(lookupAccount('Nobody Ltd'), { name: 'Nobody Ltd', arr: 0, tier: 'Unknown', renewal: 'Unknown' });
  assert.equal(lookupAccount('').name, 'Unknown');
  assert.equal(lookupAccount(undefined).arr, 0);
});

test('accountKey is storage-safe', () => {
  assert.equal(accountKey('  Acme Corp! '), 'acme-corp-');
});

// --- evidence --------------------------------------------------------------
test('summarise counts distinct accounts once for revenue but every call', () => {
  const s = summarise([
    { customer: 'A', arr: 100 }, { customer: 'A', arr: 100 }, { customer: 'B', arr: 50 },
  ]);
  assert.deepEqual(s, { accounts: 2, calls: 3, arr: 150 });
});

// Fake Jira client: keeps issue properties in memory and records PUTs to the issue.
function fakeJira(initial = []) {
  const state = { records: initial, issuePuts: [] };
  return {
    state,
    async requestJira(path, opts = {}) {
      if (path.includes('/properties/')) {
        if (opts.method === 'PUT') { state.records = JSON.parse(opts.body).records; return { ok: true, status: 200 }; }
        return state.records.length
          ? { ok: true, status: 200, json: async () => ({ value: { records: state.records } }) }
          : { ok: false, status: 404 };
      }
      state.issuePuts.push(JSON.parse(opts.body));
      return { ok: true, status: 204 };
    },
  };
}

test('recordEvidence replaces the record for the same call (idempotent)', async () => {
  const jira = fakeJira();
  const entry = { issueKey: 'CC-1', customer: 'Acme Corp', quote: 'we need SSO', callEpic: 'CC-10', severity: 'Medium' };
  await recordEvidence(jira, entry);
  const summary = await recordEvidence(jira, { ...entry, quote: 'we really need SSO' });
  assert.equal(jira.state.records.length, 1);
  assert.equal(jira.state.records[0].quote, 'we really need SSO');
  assert.deepEqual(summary, { accounts: 1, calls: 1, arr: 240000 });
});

test('priority is raised to High once revenue at stake reaches 400k', async () => {
  const jira = fakeJira();
  await recordEvidence(jira, { issueKey: 'CC-1', customer: 'Acme Corp', quote: 'q1', callEpic: 'CC-10' }); // 240k
  assert.equal(jira.state.issuePuts.length, 0);
  await recordEvidence(jira, { issueKey: 'CC-1', customer: 'Northstar Logistics', quote: 'q2', callEpic: 'CC-11' }); // +480k
  assert.deepEqual(jira.state.issuePuts[0], { fields: { priority: { name: 'High' } } });
});

test('priority is NOT raised when every customer called it Low urgency', async () => {
  const jira = fakeJira();
  await recordEvidence(jira, { issueKey: 'CC-2', customer: 'Vertex Mining', quote: 'q', callEpic: 'CC-12', severity: 'Low' }); // 520k
  assert.equal(jira.state.issuePuts.length, 0);
});

// --- web trigger -----------------------------------------------------------
const req = (headers, body) => ({ headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
const SECRET = 's3cret';

test('web trigger fails closed when no secret is configured', async () => {
  delete process.env.WEBHOOK_SECRET;
  const res = await onCallCompleted(req({ 'x-call-context-secret': 'anything' }, { callId: 'demo-001' }));
  assert.equal(res.statusCode, 401);
});

test('web trigger rejects missing and wrong secrets', async () => {
  process.env.WEBHOOK_SECRET = SECRET;
  assert.equal((await onCallCompleted(req({}, { callId: 'x' }))).statusCode, 401);
  assert.equal((await onCallCompleted(req({ 'x-call-context-secret': 'nope' }, { callId: 'x' }))).statusCode, 401);
});

test('web trigger validates the body', async () => {
  process.env.WEBHOOK_SECRET = SECRET;
  const h = { 'x-call-context-secret': SECRET };
  assert.equal((await onCallCompleted(req(h, '{not json'))).statusCode, 400);
  assert.equal((await onCallCompleted(req(h, {}))).statusCode, 400);
});

test('web trigger queues a call (plain, nested Gong shape, any header case, array header)', async () => {
  process.env.WEBHOOK_SECRET = SECRET;
  pushed.length = 0;
  const a = await onCallCompleted(req({ 'X-Call-Context-Secret': [SECRET] }, { callId: 'demo-001' }));
  const b = await onCallCompleted(req({ 'x-call-context-secret': SECRET }, { callData: { metaData: { id: 987 } } }));
  assert.equal(a.statusCode, 202);
  assert.equal(b.statusCode, 202);
  assert.deepEqual(pushed.map((p) => p.body.callId), ['demo-001', '987']);
});

// --- demo calls and helpers -----------------------------------------------
test('demo calls: list, fetch, unknown id', async () => {
  const list = await fetchGongTranscript({ callId: 'list' });
  assert.equal(list.mode, 'demo');
  assert.ok(list.availableCalls.length >= 7);
  const call = await fetchGongTranscript({ callId: 'demo-001' });
  assert.ok(call.transcript && call.transcript.length > 100);
  assert.match((await fetchGongTranscript({ callId: 'demo-999' })).error, /Unknown demo call/);
});

test('escapeHtml and issueLink', () => {
  assert.equal(escapeHtml('<a & b>'), '&lt;a &amp; b&gt;');
  assert.equal(issueLink('CC-7', 'https://x.atlassian.net'), '<a href="https://x.atlassian.net/browse/CC-7">CC-7</a>');
  assert.equal(issueLink('CC-7', ''), 'CC-7');
  assert.equal(issueLink('<script>', 'https://x'), '&lt;script&gt;');
});

// --- demo-008 (added for the live end-to-end test) -------------------------
test('demo-008 exists, its account is known, and it contains the quotes the test expects', async () => {
  const call = await fetchGongTranscript({ callId: 'demo-008' });
  assert.equal(call.mode, 'demo');
  assert.equal(lookupAccount('Summit Freight').arr, 360000);
  for (const quote of ['Security will not approve the expansion without SSO.', 'They need to mark deliveries complete offline and have it sync later.']) {
    assert.ok(call.transcript.includes(quote), quote);
  }
});

test('demo-010 exists, its account is known, and its quotes are verbatim in the transcript', async () => {
  const call = await fetchGongTranscript({ callId: 'demo-010' });
  assert.equal(lookupAccount('Pinecrest Health').arr, 280000);
  for (const quote of ['we need a read-only auditor role so our compliance team can see everything without being able to change anything.', 'We also need audit logs we can export to our SIEM, because right now we screenshot things for the auditors.']) {
    assert.ok(call.transcript.includes(quote), quote);
  }
});
