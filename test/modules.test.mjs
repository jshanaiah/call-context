import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSite } from './fake-site.mjs';

const { onIssueUpdated } = await import('../src/outreach.js');
const { generateTrendDigest, weeklyDigest } = await import('../src/digest.js');
const { ingestSignal, onConnectionChange } = await import('../src/graph.js');
const { syncTeamworkGraph } = await import('../src/sync.js');
const { fetchGongTranscript } = await import('../src/gong.js');
const { addEvidenceToIssue } = await import('../src/index.js');

let site;
beforeEach(() => {
  site = createFakeSite();
  site.install();
  globalThis.__llm = undefined;
  globalThis.__graphCalls = [];
  globalThis.__graphThrows = false;
  globalThis.__graphResponse = undefined;
  globalThis.__kvs = new Map([['twg-connection', { connectionId: 'conn-1' }]]);
  delete process.env.GRAPH_CONNECTION_ID;
});

// Seeds a signal issue with evidence records, the way the pipeline leaves it.
function seed(summary, records, status = 'To Do') {
  const key = site.createIssue({ summary, labels: ['call-context'], parent: { key: 'CC-0' }, status: { name: status } });
  site.issues.get(key).props.callContextEvidence = { records };
  return key;
}
const rec = (customer, arr, quote, extra = {}) => ({ customer, arr, quote, signalType: 'feature request', severity: 'High', callEpic: `E-${customer}`, recordedAt: new Date().toISOString(), ...extra });
const done = (key) => ({ issue: { key }, changelog: { items: [{ field: 'status', toString: 'Done' }] } });

// --- follow-up drafts on Done ---------------------------------------------
test('outreach ignores updates that are not a move to a done status', async () => {
  const key = seed('SSO', [rec('Acme Corp', 240000, 'need SSO')]);
  await onIssueUpdated({ issue: { key }, changelog: { items: [{ field: 'summary', toString: 'x' }] } });
  await onIssueUpdated({ issue: { key }, changelog: { items: [{ field: 'status', toString: 'In Progress' }] } });
  await onIssueUpdated({ issue: { key } });
  assert.equal(site.writes().length, 0);
});

test('outreach does nothing for a done issue with no customer evidence', async () => {
  const key = site.createIssue({ summary: 'Internal chore', labels: [] });
  await onIssueUpdated(done(key));
  assert.equal(site.writes().length, 0);
});

test('on Done, one draft per account quoting its own words is posted as a comment only', async () => {
  const key = seed('SSO', [rec('Acme Corp', 240000, 'old quote'), rec('Acme Corp', 240000, 'newest Acme quote', { callEpic: 'E2' }), rec('Brightwave Analytics', 120000, 'Brightwave quote')]);
  globalThis.__llm = async (p) => `Draft for ${p.match(/to the (.+?) team/)[1]}: ${p.match(/words from the call: "(.+?)"/)[1]}`;
  await onIssueUpdated(done(key));

  const writes = site.writes();
  assert.equal(writes.length, 1, 'only one write: the comment');
  assert.match(writes[0].path, /\/comment$/);
  const text = JSON.stringify(writes[0].body);
  assert.match(text, /Drafts only: nothing has been sent/);
  assert.match(text, /Draft for Acme Corp: newest Acme quote/);
  assert.match(text, /Draft for Brightwave Analytics: Brightwave quote/);
  assert.ok(!text.includes('old quote'), 'only the latest quote per account is used');
  assert.ok(globalThis.__kvs.has(`outreach:${key}`));
});

test('an issue is drafted only once, even if reopened and closed again', async () => {
  const key = seed('SSO', [rec('Acme Corp', 240000, 'q')]);
  globalThis.__llm = async () => 'Hello';
  await onIssueUpdated(done(key));
  await onIssueUpdated(done(key));
  assert.equal(site.writes().length, 1);
});

test('outreach falls back to the fixed template when the model fails or returns nothing', async () => {
  const k1 = seed('SSO', [rec('Acme Corp', 240000, 'we need SSO')]);
  globalThis.__llm = async () => { throw new Error('down'); };
  await onIssueUpdated(done(k1));
  assert.match(JSON.stringify(site.writes()[0].body), /you told us: \\"we need SSO\\"/);

  const k2 = seed('Audit', [rec('Acme Corp', 240000, 'need logs')]);
  globalThis.__llm = async () => '   ';
  await onIssueUpdated(done(k2));
  assert.match(JSON.stringify(site.writes()[1].body), /you told us: \\"need logs\\"/);
});

// --- weekly digest ---------------------------------------------------------
test('digest ranks issues by revenue, caps the table at 5 and relabels old signal types', async () => {
  for (let i = 1; i <= 7; i++) seed(`Issue ${i}`, [rec(`Cust${i}`, i * 1000, 'q', { signalType: i === 1 ? 'signal' : 'risk' })]);
  const result = await generateTrendDigest();
  const body = site.pages[0].body;
  assert.match(result.title, /^Customer signal digest - \d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
  assert.match(result.link, /^https:\/\/demo\.atlassian\.net\/wiki\/spaces/);
  const rows = [...body.matchAll(/<tr><td>.*?CC-(\d+)<\/a><\/td>/g)].map((m) => m[1]);
  assert.deepEqual(rows, ['7', '6', '5', '4', '3'], 'highest revenue first, top 5 only');
  assert.match(body, /<strong>7<\/strong> tracked signals/);
  assert.match(body, /unclassified: 1/);
  assert.match(body, /risk: 6/);
});

test('digest counts only mentions from the last 7 days as new', async () => {
  const old = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
  seed('A', [rec('X', 1000, 'q', { recordedAt: old }), rec('Y', 1000, 'q')]);
  await weeklyDigest();
  assert.match(site.pages[0].body, /<strong>1<\/strong> new customer mentions/);
});

test('digest with no evidence says so, and fails clearly without a Confluence space', async () => {
  await generateTrendDigest();
  assert.match(site.pages[0].body, /No signals recorded yet/);
  const noSpace = createFakeSite({ spaces: false });
  noSpace.install();
  await assert.rejects(generateTrendDigest(), /No Confluence space/);
});

// --- Teamwork Graph --------------------------------------------------------
const signal = { issueKey: 'CC-5', title: 'SSO', signalType: 'feature request', severity: 'High', customer: 'Acme Corp', impact: 'Blocks renewal', nextStep: 'Scope' };

test('graph ingest sends a workspace-visible document linked to the issue', async () => {
  assert.equal(await ingestSignal(site.jira, signal), 'ingested');
  const call = globalThis.__graphCalls[0];
  assert.equal(call.connectionId, 'conn-1');
  const doc = call.objects[0];
  assert.equal(doc.id, 'signal-CC-5');
  assert.equal(doc.url, 'https://demo.atlassian.net/browse/CC-5');
  assert.deepEqual(doc.associations.set, [{ associationType: 'issueIdOrKeys', values: ['CC-5'] }]);
  assert.equal(doc['atlassian:document'].type.category, 'DOCUMENT');
});

test('graph ingest is skipped without a connection and falls back to GRAPH_CONNECTION_ID', async () => {
  globalThis.__kvs.clear();
  assert.match(await ingestSignal(site.jira, signal), /^skipped/);
  assert.equal(globalThis.__graphCalls.length, 0);
  process.env.GRAPH_CONNECTION_ID = 'env-conn';
  assert.equal(await ingestSignal(site.jira, signal), 'ingested');
  assert.equal(globalThis.__graphCalls[0].connectionId, 'env-conn');
});

test('graph ingest never throws: rejections and outages become status strings', async () => {
  globalThis.__graphResponse = { success: true, results: { rejected: [{ id: 'x' }] } };
  assert.equal(await ingestSignal(site.jira, signal), 'rejected by Teamwork Graph');
  globalThis.__graphThrows = true;
  assert.equal(await ingestSignal(site.jira, signal), 'failed');
});

test('connector events save and remove the connection id', async () => {
  globalThis.__kvs.clear();
  await onConnectionChange({ action: 'CREATED', connectionId: 'abc' }, {});
  assert.deepEqual(globalThis.__kvs.get('twg-connection'), { connectionId: 'abc' });
  await onConnectionChange({ action: 'DELETED' }, {});
  assert.equal(globalThis.__kvs.has('twg-connection'), false);
});

test('sync writes every issue that has evidence, derived data only', async () => {
  seed('SSO', [rec('Acme Corp', 240000, 'SECRET QUOTE ONE'), rec('Brightwave Analytics', 120000, 'SECRET QUOTE TWO')]);
  seed('Audit', [rec('Cobalt Retail', 300000, 'SECRET QUOTE THREE')]);
  site.createIssue({ summary: 'No evidence', labels: ['call-context'], parent: { key: 'CC-0' } });
  const result = await syncTeamworkGraph();
  assert.deepEqual(result, { issuesChecked: 3, statuses: { ingested: 2 } });
  const sent = JSON.stringify(globalThis.__graphCalls);
  assert.ok(!sent.includes('SECRET QUOTE'), 'quotes must never reach the graph');
  assert.match(sent, /2 accounts, 2 calls, \$360,000 annual revenue at stake/);
});

// --- live Gong mode --------------------------------------------------------
afterEach(() => {
  for (const k of ['GONG_ACCESS_KEY', 'GONG_ACCESS_SECRET', 'GONG_BASE_URL']) delete process.env[k];
  globalThis.__fetch = undefined;
});
function gongEnv() {
  process.env.GONG_ACCESS_KEY = 'key'; process.env.GONG_ACCESS_SECRET = 'secret'; process.env.GONG_BASE_URL = 'https://api.gong.test';
}

test('live Gong mode builds "Name: text" lines with Basic auth', async () => {
  gongEnv();
  const seen = [];
  globalThis.__fetch = async (url, opts) => {
    seen.push({ url, opts });
    const data = url.endsWith('/transcript')
      ? { callTranscripts: [{ transcript: [{ speakerId: 's1', sentences: [{ text: 'Hello' }, { text: 'there.' }] }, { speakerId: 's9', sentences: [{ text: 'Hi' }] }] }] }
      : { calls: [{ metaData: { title: 'Acme sync', started: '2026-11-10T10:00:00Z' }, parties: [{ speakerId: 's1', name: 'Maya' }] }] };
    return { ok: true, json: async () => data };
  };
  const call = await fetchGongTranscript({ callId: 'g-1' });
  assert.equal(call.mode, 'gong');
  assert.equal(call.title, 'Acme sync');
  assert.equal(call.transcript, 'Maya: Hello there.\nUnknown speaker: Hi');
  assert.equal(seen.length, 2);
  assert.equal(seen[0].opts.headers.Authorization, `Basic ${Buffer.from('key:secret').toString('base64')}`);
  assert.deepEqual(JSON.parse(seen[0].opts.body), { filter: { callIds: ['g-1'] } });
});

test('live Gong mode surfaces API failures', async () => {
  gongEnv();
  globalThis.__fetch = async () => ({ ok: false, status: 403 });
  await assert.rejects(fetchGongTranscript({ callId: 'g-1' }), /status 403/);
});

test('partial Gong credentials keep the app in demo mode', async () => {
  process.env.GONG_ACCESS_KEY = 'key';
  assert.equal((await fetchGongTranscript({ callId: 'demo-001' })).mode, 'demo');
});

// --- chat path: add-evidence action drafts a follow-up for shipped issues ----
const commentsOf = (key) => site.issues.get(key).comments || [];

test('chat add-evidence on an already-shipped issue also drafts a follow-up for that account', async () => {
  const key = seed('SAML SSO', [rec('Acme Corp', 240000, 'need SSO')], 'Done');
  globalThis.__llm = async (p) => `Good news ${p.match(/to the (.+?) team/)[1]}: it shipped.`;
  const result = await addEvidenceToIssue({ issueKey: key, customer: 'Cobalt Retail', quote: 'Okta sign in please', callReference: 'EO-90' });
  assert.equal(result.updated, true);
  assert.equal(result.followUpDrafted, true);
  const text = JSON.stringify(commentsOf(key));
  assert.match(text, /Already shipped: follow-up draft for Cobalt Retail/);
  assert.match(text, /Good news Cobalt Retail/);
  assert.match(text, /nothing has been sent/);
});

test('chat add-evidence on an open issue adds evidence only, no draft', async () => {
  const key = seed('Audit log', [rec('Acme Corp', 240000, 'need logs')], 'To Do');
  globalThis.__llm = async () => { throw new Error('should not draft'); };
  const result = await addEvidenceToIssue({ issueKey: key, customer: 'Cobalt Retail', quote: 'logs please', callReference: 'EO-91' });
  assert.equal(result.updated, true);
  assert.equal(result.followUpDrafted, false);
  assert.equal(commentsOf(key).length, 1);
});

test('chat add-evidence repeated for the same call drafts only once', async () => {
  const key = seed('SAML SSO', [rec('Acme Corp', 240000, 'need SSO')], 'Done');
  globalThis.__llm = async () => 'Hello';
  const args = { issueKey: key, customer: 'Cobalt Retail', quote: 'q', callReference: 'EO-92' };
  const first = await addEvidenceToIssue(args);
  const second = await addEvidenceToIssue(args);
  assert.equal(first.followUpDrafted, true);
  assert.equal(second.updated, false);
  assert.equal(second.followUpDrafted, false);
  assert.equal(commentsOf(key).length, 2);
});

test('a failed draft never fails the chat action: evidence is still saved', async () => {
  const key = seed('SAML SSO', [rec('Acme Corp', 240000, 'need SSO')], 'Done');
  globalThis.__llm = async () => { throw new Error('model down'); };
  const result = await addEvidenceToIssue({ issueKey: key, customer: 'Cobalt Retail', quote: 'Okta please', callReference: 'EO-93' });
  assert.equal(result.updated, true);
  assert.equal(result.followUpDrafted, true, 'falls back to the fixed template');
  assert.match(JSON.stringify(commentsOf(key)), /you told us/);
});
