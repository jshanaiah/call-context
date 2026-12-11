import { route } from '@forge/api';
import { lookupAccount } from './accounts';

// Evidence is stored on the Jira issue itself as an issue property, so every
// part of the app (actions, the issue panel, the trigger) reads the same data
// through the Jira REST API, whichever installation it runs under.
//
// Every function takes a `client`, which is either api.asUser() or
// api.asApp(): actions and the panel use the user, the trigger uses the app.

// Name of the issue property that holds the evidence records.
const PROPERTY = 'callContextEvidence';

// Total yearly revenue at stake above which an issue is raised to High.
const HIGH_PRIORITY_ARR = 400000;

// Returns all evidence records stored on one issue.
export async function getEvidence(client, issueKey) {
  const response = await client.requestJira(
    route`/rest/api/3/issue/${issueKey}/properties/${PROPERTY}`
  );
  // A missing property just means no evidence has been recorded yet.
  if (response.status === 404) {
    return [];
  }
  if (!response.ok) {
    throw new Error(`Could not read evidence for ${issueKey}: ${response.status}`);
  }
  const data = await response.json();
  return (data.value && data.value.records) || [];
}

// Returns the keys of every signal issue this app has created. Signal issues
// carry the call-context label and sit under a call epic.
export async function getIndexedIssues(client) {
  const jql = 'labels = "call-context" AND parent is not EMPTY ORDER BY created DESC';
  const response = await client.requestJira(
    route`/rest/api/3/search/jql?jql=${jql}&maxResults=100&fields=summary`
  );
  const data = await response.json();
  return (data.issues || []).map((issue) => issue.key);
}

// Returns the keys of the issues an account has raised.
export async function getAccountIssues(client, customer) {
  const accountName = lookupAccount(customer).name;
  const matching = [];
  for (const issueKey of await getIndexedIssues(client)) {
    const records = await getEvidence(client, issueKey);
    if (records.some((record) => record.customer === accountName)) {
      matching.push(issueKey);
    }
  }
  return matching;
}

// Summarises evidence records: distinct accounts, calls and revenue at stake.
export function summarise(records) {
  const accounts = new Map();
  records.forEach((record) => accounts.set(record.customer, record.arr));
  const arr = [...accounts.values()].reduce((sum, value) => sum + value, 0);
  return { accounts: accounts.size, calls: records.length, arr };
}

// Stores one piece of customer evidence on a Jira issue. Re-recording the same
// call for the same issue replaces the earlier record.
export async function recordEvidence(client, entry) {
  const account = lookupAccount(entry.customer);
  const record = {
    issueKey: entry.issueKey,
    customer: account.name,
    arr: account.arr,
    tier: account.tier,
    signalType: entry.signalType || 'signal',
    severity: entry.severity || 'Medium',
    quote: entry.quote,
    callEpic: entry.callEpic,
    recordedAt: new Date().toISOString(),
  };

  const records = (await getEvidence(client, entry.issueKey)).filter(
    (existing) => existing.callEpic !== entry.callEpic
  );
  records.push(record);

  const response = await client.requestJira(
    route`/rest/api/3/issue/${entry.issueKey}/properties/${PROPERTY}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records }),
    }
  );
  if (!response.ok) {
    throw new Error(`Could not store evidence on ${entry.issueKey}: ${response.status}`);
  }

  await raisePriorityIfNeeded(client, entry.issueKey, records);
  return summarise(records);
}

// Raises an issue to High once enough revenue is behind it. Best-effort: a
// project without a priority field simply keeps its current priority.
async function raisePriorityIfNeeded(client, issueKey, records) {
  if (summarise(records).arr < HIGH_PRIORITY_ARR) {
    return;
  }
  // A customer who called it low urgency should not be overridden by revenue.
  if (records.every((record) => record.severity === 'Low')) {
    return;
  }
  try {
    await client.requestJira(route`/rest/api/3/issue/${issueKey}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields: { priority: { name: 'High' } } }),
    });
  } catch (error) {
    console.error('Could not raise priority', error);
  }
}
