import api, { route } from '@forge/api';
import { escapeHtml, issueLink } from './index';
import { getSiteUrl } from './graph';
import { getEvidence, getIndexedIssues, summarise } from './evidence';

// Length of the "new this week" window, in milliseconds.
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// Builds the digest page body from stored evidence.
async function buildDigestBody(client) {
  const siteUrl = await getSiteUrl(client);
  const issueKeys = await getIndexedIssues(client);
  const rows = [];
  const countsByType = {};
  let newThisWeek = 0;

  for (const issueKey of issueKeys) {
    const records = await getEvidence(client, issueKey);
    // Issues with no recorded evidence say nothing about customers.
    if (records.length === 0) {
      continue;
    }
    const totals = summarise(records);
    rows.push({ issueKey, ...totals });
    records.forEach((record) => {
      // Older records were saved with the placeholder type "signal".
      const type =
        record.signalType === 'signal' ? 'unclassified' : record.signalType;
      countsByType[type] = (countsByType[type] || 0) + 1;
      if (Date.now() - Date.parse(record.recordedAt) < WEEK_MS) {
        newThisWeek += 1;
      }
    });
  }

  rows.sort((a, b) => b.arr - a.arr || b.accounts - a.accounts);
  const topRows = rows
    .slice(0, 5)
    .map(
      (row) =>
        `<tr><td>${issueLink(row.issueKey, siteUrl)}</td><td>${row.accounts}</td>` +
        `<td>${row.calls}</td><td>$${row.arr.toLocaleString('en-US')}</td></tr>`
    )
    .join('');
  const typeItems = Object.entries(countsByType)
    .map(([type, count]) => `<li>${escapeHtml(type)}: ${count}</li>`)
    .join('');

  return (
    `<p><strong>${rows.length}</strong> tracked signals, ` +
    `<strong>${newThisWeek}</strong> new customer mentions in the last 7 days.</p>` +
    '<h2>Top requested, ranked by revenue at stake</h2>' +
    (topRows
      ? '<table><tbody><tr><th>Issue</th><th>Accounts</th><th>Calls</th><th>Annual revenue</th></tr>' +
        `${topRows}</tbody></table>`
      : '<p>No signals recorded yet.</p>') +
    '<h2>Mentions by signal type</h2>' +
    (typeItems ? `<ul>${typeItems}</ul>` : '<p>None yet.</p>')
  );
}

// Creates the digest page as the given client (asUser for the action, asApp
// for the scheduled run) and returns its link.
async function createDigestPage(client) {
  const spacesResponse = await client.requestConfluence(
    route`/wiki/api/v2/spaces?limit=1`
  );
  const spaces = await spacesResponse.json();
  if (!spaces.results || spaces.results.length === 0) {
    throw new Error('No Confluence space is available for the digest.');
  }

  // The time is included so that generating the digest more than once in a day
  // does not collide with an existing page of the same title.
  const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const title = `Customer signal digest - ${stamp} UTC`;
  const response = await client.requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      spaceId: spaces.results[0].id,
      status: 'current',
      title,
      body: { representation: 'storage', value: await buildDigestBody(client) },
    }),
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(`Digest page creation failed: ${JSON.stringify(data)}`);
  }
  const links = data._links || {};
  return { title, link: links.base ? links.base + links.webui : null };
}

// Action: generates the digest on demand, as the invoking user.
export async function generateTrendDigest() {
  console.log('Action generate-trend-digest');
  return createDigestPage(api.asUser());
}

// Scheduled trigger: generates the digest weekly, as the app.
export async function weeklyDigest() {
  await createDigestPage(api.asApp());
}
