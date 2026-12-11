import api, { route } from '@forge/api';
import { lookupAccount } from './accounts';
import {
  getAccountIssues,
  getEvidence,
  summarise,
} from './evidence';

// Statuses treated as "shipped" when sorting an account's requests.
const DONE_STATUSES = ['Done', 'Released', 'Closed', 'Resolved'];

// Removes characters that would break a JQL text search string.
function sanitize(text) {
  return String(text).replace(/["\\]/g, ' ').trim();
}

// Loads summary and status for a list of issue keys in one search.
async function getIssueDetails(issueKeys) {
  if (issueKeys.length === 0) {
    return {};
  }
  const jql = `key in (${issueKeys.join(',')})`;
  const response = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/search/jql?jql=${jql}&maxResults=50&fields=summary,status,priority`
    );
  const data = await response.json();
  const details = {};
  (data.issues || []).forEach((issue) => {
    details[issue.key] = {
      summary: issue.fields.summary,
      status: issue.fields.status.name,
      priority: issue.fields.priority ? issue.fields.priority.name : 'Not set',
    };
  });
  return details;
}

// Action: gathers everything a rep needs before a call with one account.
export async function prepareCallBrief(payload) {
  console.log(`Action prepare-call-brief: ${payload.customer}`);
  const account = lookupAccount(payload.customer);
  const client = api.asUser();
  const issueKeys = await getAccountIssues(client, account.name);
  const details = await getIssueDetails(issueKeys);

  const requests = [];
  for (const issueKey of issueKeys) {
    const records = (await getEvidence(client, issueKey)).filter(
      (record) => record.customer === account.name
    );
    const detail = details[issueKey] || { summary: issueKey, status: 'Unknown' };
    requests.push({
      issueKey,
      summary: detail.summary,
      status: detail.status,
      priority: detail.priority || 'Not set',
      lastQuote: records.length ? records[records.length - 1].quote : '',
    });
  }

  // Other work that mentions the account but was not created by this app,
  // such as support tickets.
  const customerText = sanitize(account.name);
  const jql = `text ~ "${customerText}" AND (labels is EMPTY OR labels != "call-context") ORDER BY updated DESC`;
  const otherResponse = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/search/jql?jql=${jql}&maxResults=5&fields=summary,status`
    );
  const other = await otherResponse.json();

  return {
    account,
    openRequests: requests.filter((r) => !DONE_STATUSES.includes(r.status)),
    shippedSinceTheyAsked: requests.filter((r) =>
      DONE_STATUSES.includes(r.status)
    ),
    otherRelatedWork: (other.issues || []).map((issue) => ({
      key: issue.key,
      summary: issue.fields.summary,
      status: issue.fields.status.name,
    })),
  };
}

// Action: finds what customers have said about a topic across all calls.
export async function getCustomerEvidence(payload) {
  console.log(`Action get-customer-evidence: ${payload.topic}`);
  const client = api.asUser();
  const topic = sanitize(payload.topic);
  const jql = `text ~ "${topic}" AND labels = "call-context" ORDER BY created DESC`;
  const response = await api
    .asUser()
    .requestJira(
      route`/rest/api/3/search/jql?jql=${jql}&maxResults=10&fields=summary,status`
    );
  const data = await response.json();

  const results = [];
  for (const issue of data.issues || []) {
    const records = await getEvidence(client, issue.key);
    const totals = summarise(records);
    results.push({
      issueKey: issue.key,
      summary: issue.fields.summary,
      status: issue.fields.status.name,
      accounts: totals.accounts,
      calls: totals.calls,
      annualRevenueAtStake: totals.arr,
      customers: [...new Set(records.map((record) => record.customer))],
    });
  }
  return { topic: payload.topic, results };
}
