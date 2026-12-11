import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSite } from './fake-site.mjs';

const { runPipeline, analyseTranscript, processCall } = await import('../src/pipeline.js');
const { DEMO_CALLS } = await import('../src/demo-data.js');

const call1 = { callId: 'demo-001', ...DEMO_CALLS['demo-001'] };
const call2 = { callId: 'demo-002', ...DEMO_CALLS['demo-002'] };

const sso1 = {
  title: 'SAML single sign-on', type: 'feature request', severity: 'High', impact: 'Blocks renewal',
  quote: "Without SSO, I can't get sign-off from security.", nextStep: 'Scope SSO', keywords: 'sso saml sign-on',
};
const audit1 = {
  title: 'Audit log export', type: 'feature request', severity: 'Medium', impact: 'Auditors',
  quote: 'We need to export who changed what, ideally to our SIEM.', nextStep: 'Scope export', keywords: 'audit log export',
};
const analysis1 = (signals) => ({
  customer: 'Acme Corp', callDate: '2026-11-10', title: 'Acme security review', summary: 'Two blockers.',
  sentiment: 'Neutral', participants: ['Maya Chen, Head of IT'], competitors: ['Globex'], actionItems: ['Send roadmap'],
  openQuestions: [], signals,
});

let site;
beforeEach(() => {
  site = createFakeSite();
  site.install();
  globalThis.__llm = async () => 'NONE';
  globalThis.__graphCalls = [];
  globalThis.__kvs = new Map([['twg-connection', { connectionId: 'conn-1' }]]);
});

const signalIssues = () => [...site.issues.values()].filter((i) => i.fields.parent);

// --- quote verification ----------------------------------------------------
test('signals whose quote is not in the transcript are dropped', async () => {
  const fabricated = { ...audit1, title: 'Made up', quote: 'We will pay double for a unicorn feature.' };
  const result = await runPipeline(site.jira, call1, analysis1([sso1, fabricated]));
  assert.equal(signalIssues().length, 1);
  assert.equal(signalIssues()[0].fields.summary, 'SAML single sign-on');
  assert.deepEqual(result.outcomes, ['CC-2 created']);
});

test('quote check ignores case, whitespace and curly quotes', async () => {
  const loose = { ...sso1, quote: "WITHOUT  SSO,\n I can’t get sign-off from security." };
  await runPipeline(site.jira, call1, analysis1([loose]));
  assert.equal(signalIssues().length, 1);
});

test('a signal with no quote is dropped', async () => {
  await runPipeline(site.jira, call1, analysis1([{ ...sso1, quote: '' }]));
  assert.equal(signalIssues().length, 0);
});

test('at most 6 signals are created per call', async () => {
  const many = Array.from({ length: 9 }, (_, i) => ({ ...sso1, title: `Signal ${i}`, keywords: `zz${i}` }));
  await runPipeline(site.jira, call1, analysis1(many));
  assert.equal(signalIssues().length, 6);
});

// --- creation --------------------------------------------------------------
test('a new call creates an epic, signal issues, evidence and a Confluence brief', async () => {
  const result = await runPipeline(site.jira, call1, analysis1([sso1, audit1]));
  const epic = site.issues.get(result.epicKey);
  assert.ok(epic.fields.labels.includes('call-context'));
  assert.ok(epic.fields.labels.includes('call-acme-corp-2026-11-10'));
  assert.equal(signalIssues().length, 2);
  signalIssues().forEach((i) => {
    assert.equal(i.fields.parent.key, result.epicKey);
    assert.equal(i.props.callContextEvidence.records[0].customer, 'Acme Corp');
  });
  assert.equal(site.pages.length, 1);
  assert.match(site.pages[0].title, /^Call brief: Acme Corp - 2026-11-10$/);
  assert.match(site.pages[0].body, /CC-2/);
  assert.ok(result.brief);
});

test('severity maps to a priority and signal type to an issue type', async () => {
  await runPipeline(site.jira, call1, analysis1([{ ...sso1, severity: 'High' }, { ...audit1, type: 'risk', severity: 'Low' }]));
  const [a, b] = signalIssues();
  assert.deepEqual([a.fields.issuetype.name, a.fields.priority.name], ['Story', 'High']);
  assert.deepEqual([b.fields.issuetype.name, b.fields.priority.name], ['Bug', 'Low']);
});

test('pipeline throws when the analysis has no customer or no project supports epics', async () => {
  await assert.rejects(runPipeline(site.jira, call1, { ...analysis1([]), customer: '' }), /did not identify a customer/);
  const noEpics = createFakeSite({ epics: false });
  await assert.rejects(runPipeline(noEpics.jira, call1, analysis1([])), /No Jira project/);
});

// --- idempotency -----------------------------------------------------------
test('processing the same call twice creates nothing the second time', async () => {
  const first = await runPipeline(site.jira, call1, analysis1([sso1, audit1]));
  const issuesBefore = site.issues.size;
  const writesBefore = site.writes().length;
  // The model is not deterministic: the second run extracts a different signal.
  const second = await runPipeline(site.jira, call1, analysis1([{ ...sso1, title: 'Brand new wording', keywords: 'new' }]));
  assert.equal(second.reused, true);
  assert.equal(second.epicKey, first.epicKey);
  assert.deepEqual(second.outcomes, ['already processed']);
  assert.equal(site.issues.size, issuesBefore);
  assert.equal(site.writes().length, writesBefore);
  assert.equal(site.pages.length, 1);
});

// --- repeat-request merging ------------------------------------------------
const sso2 = {
  title: 'Sign in with Azure AD', type: 'feature request', severity: 'High', impact: 'Blocks rollout',
  quote: 'For the rollout to finance and legal, yes.', nextStep: 'Scope SSO', keywords: 'sso sign-on azure',
};
const analysis2 = (signals) => ({ ...analysis1(signals), customer: 'Brightwave Analytics', callDate: '2026-11-17', title: 'Brightwave onboarding' });

test('a second customer asking for the same thing is merged into the existing issue', async () => {
  await runPipeline(site.jira, call1, analysis1([sso1]));
  assert.equal(signalIssues().length, 1);

  let prompt;
  globalThis.__llm = async (p) => { prompt = p; return 'CC-2'; };
  const result = await runPipeline(site.jira, call2, analysis2([sso2]));

  assert.deepEqual(result.outcomes, ['CC-2 matched']);
  assert.equal(signalIssues().length, 1, 'no duplicate issue');
  assert.match(prompt, /CC-2: SAML single sign-on/);
  const records = site.issues.get('CC-2').props.callContextEvidence.records;
  assert.deepEqual(records.map((r) => r.customer).sort(), ['Acme Corp', 'Brightwave Analytics']);
  assert.equal(site.issues.get('CC-2').comments.length, 1, 'a comment records the repeat request');
  // 240k + 120k stays under the 400k High threshold, so priority is untouched.
  assert.equal(site.issues.get('CC-2').fields.priority.name, 'High');
});

test('when the model answers NONE a new issue is created', async () => {
  await runPipeline(site.jira, call1, analysis1([sso1]));
  globalThis.__llm = async () => 'NONE';
  await runPipeline(site.jira, call2, analysis2([sso2]));
  assert.equal(signalIssues().length, 2);
});

test('a model answer that is not one of the candidates is ignored', async () => {
  await runPipeline(site.jira, call1, analysis1([sso1]));
  globalThis.__llm = async () => 'CC-999';
  await runPipeline(site.jira, call2, analysis2([sso2]));
  assert.equal(signalIssues().length, 2);
});

test('the model is not asked when no existing issue shares a keyword', async () => {
  await runPipeline(site.jira, call1, analysis1([sso1]));
  let asked = false;
  globalThis.__llm = async () => { asked = true; return 'NONE'; };
  await runPipeline(site.jira, call2, analysis2([{ ...sso2, keywords: 'zzzz qqqq' }]));
  assert.equal(asked, false);
  assert.equal(signalIssues().length, 2);
});

test('epics are never offered as merge candidates', async () => {
  // The call epic title contains "Acme" but has no parent, so it cannot match.
  await runPipeline(site.jira, call1, analysis1([]));
  globalThis.__llm = async () => { throw new Error('should not be asked'); };
  await runPipeline(site.jira, call2, analysis2([{ ...sso2, keywords: 'acme' }]));
  assert.equal(signalIssues().length, 1);
});

// --- LLM analysis parsing --------------------------------------------------
const goodJson = JSON.stringify(analysis1([sso1]));

test('analyseTranscript extracts JSON from code fences and commentary', async () => {
  globalThis.__llm = async () => `Sure! Here you go:\n\`\`\`json\n${goodJson}\n\`\`\`\nHope that helps.`;
  const out = await analyseTranscript(call1);
  assert.equal(out.customer, 'Acme Corp');
  assert.equal(out.signals.length, 1);
});

test('analyseTranscript sends the transcript and rejects non-JSON replies', async () => {
  let prompt;
  globalThis.__llm = async (p) => { prompt = p; return 'I cannot do that.'; };
  await assert.rejects(analyseTranscript(call1), /did not return JSON/);
  assert.ok(prompt.includes('Maya Chen (Acme Corp, Head of IT)'));
});

test('processCall runs the whole flow from a call id with a mocked model', async () => {
  globalThis.__llm = async (p) => (p.includes('analyse customer call') ? `\`\`\`json\n${goodJson}\n\`\`\`` : 'NONE');
  await processCall({ body: { callId: 'demo-001' } });
  assert.equal(signalIssues().length, 1);
  assert.equal(site.pages.length, 1);
});

test('processCall swallows an unknown call and a model failure without throwing', async () => {
  await processCall({ body: { callId: 'demo-999' } });
  assert.equal(site.issues.size, 0);
  globalThis.__llm = async () => { throw new Error('model down'); };
  await processCall({ body: { callId: 'demo-001' } });
  assert.equal(site.issues.size, 0);
});

// --- Teamwork Graph privacy ------------------------------------------------
test('the Teamwork Graph receives derived summaries only, never quotes or transcript text', async () => {
  await runPipeline(site.jira, call1, analysis1([sso1, audit1]));
  assert.equal(globalThis.__graphCalls.length, 3, '2 signals + 1 brief');
  const sent = JSON.stringify(globalThis.__graphCalls);
  assert.ok(!sent.includes("can't get sign-off"), 'verbatim quote leaked');
  assert.ok(!sent.includes('SIEM'), 'transcript text leaked');
  assert.ok(!sent.includes('Okta'), 'transcript text leaked');
  assert.match(sent, /Customer impact: Blocks renewal/);
});

// --- already-shipped requests ---------------------------------------------
const draftLlm = (matchKey) => async (p) =>
  p.includes('An existing Jira issue') ? matchKey : `Hi team, good news: ${p.match(/shipped: "(.+?)"/)[1]} is live.`;
const commentsOn = (key) => site.issues.get(key).comments || [];

test('a request merged into an already-Done issue gets a follow-up draft for that account', async () => {
  await runPipeline(site.jira, call1, analysis1([sso1]));
  site.issues.get('CC-2').fields.status = { name: 'Done' };
  globalThis.__llm = draftLlm('CC-2');

  const result = await runPipeline(site.jira, call2, analysis2([sso2]));

  assert.deepEqual(result.outcomes, ['CC-2 matched (already shipped, follow-up drafted)']);
  const text = JSON.stringify(commentsOn('CC-2'));
  assert.match(text, /Already shipped: follow-up draft for Brightwave Analytics/);
  assert.match(text, /nothing has been sent/);
  assert.match(text, /SAML single sign-on is live/);
  // One comment records the repeat request, one holds the draft. Nothing else is written to the customer.
  assert.equal(commentsOn('CC-2').length, 2);
});

test('a request merged into an open issue gets no follow-up draft', async () => {
  await runPipeline(site.jira, call1, analysis1([sso1]));
  globalThis.__llm = draftLlm('CC-2');
  const result = await runPipeline(site.jira, call2, analysis2([sso2]));
  assert.deepEqual(result.outcomes, ['CC-2 matched']);
  assert.equal(commentsOn('CC-2').length, 1);
});

test('the shipped follow-up is drafted once, not again when the same call is re-processed', async () => {
  await runPipeline(site.jira, call1, analysis1([sso1]));
  site.issues.get('CC-2').fields.status = { name: 'Released' };
  globalThis.__llm = draftLlm('CC-2');
  await runPipeline(site.jira, call2, analysis2([sso2]));
  await runPipeline(site.jira, call2, analysis2([sso2])); // webhook retry: epic is reused
  assert.equal(commentsOn('CC-2').length, 2);
});

test('the shipped follow-up falls back to the template when the model cannot draft', async () => {
  await runPipeline(site.jira, call1, analysis1([sso1]));
  site.issues.get('CC-2').fields.status = { name: 'Done' };
  let n = 0;
  globalThis.__llm = async (p) => { if (p.includes('An existing Jira issue')) return 'CC-2'; n++; throw new Error('down'); };
  await runPipeline(site.jira, call2, analysis2([sso2]));
  assert.equal(n, 1);
  assert.match(JSON.stringify(commentsOn('CC-2')), /you told us/);
});
