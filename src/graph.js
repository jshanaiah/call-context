import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { graph } from '@forge/teamwork-graph';

// Storage key under which the Teamwork Graph connection id is kept.
const CONNECTION_KEY = 'twg-connection';

// Site URL is looked up once per function invocation and reused.
let cachedSiteUrl;

// Called by Atlassian when an admin connects, updates or removes the
// connector in Atlassian Administration. We keep the connection id so that
// later actions can write to the graph.
export async function onConnectionChange(request, context) {
  console.log(
    `Graph connector event: ${request.action}, connectionId present: ${Boolean(request.connectionId)}, install: ${context && context.installContext}`
  );
  if (request.action === 'DELETED') {
    await kvs.delete(CONNECTION_KEY);
    return;
  }
  await kvs.set(CONNECTION_KEY, { connectionId: request.connectionId });
}

// Returns the base URL of the Jira site, for building issue links.
export async function getSiteUrl(client) {
  if (!cachedSiteUrl) {
    const response = await client
      .requestJira(route`/rest/api/3/serverInfo`);
    const data = await response.json();
    cachedSiteUrl = data.baseUrl;
  }
  return cachedSiteUrl;
}

// Builds a Teamwork Graph Document object that is linked to a Jira issue.
// Only derived information is passed in; never raw transcripts or recordings.
function buildDocument({ id, title, url, text, issueKey }) {
  const now = new Date().toISOString();
  return {
    schemaVersion: '2.0',
    id,
    // Last write wins: a larger number replaces an older version of the object.
    updateSequenceNumber: Date.now(),
    displayName: title,
    url,
    createdAt: now,
    lastUpdatedAt: now,
    // Visible to everyone in the Atlassian workspace.
    permissions: [
      { accessControls: [{ principals: [{ type: 'ATLASSIAN_WORKSPACE' }] }] },
    ],
    associations: {
      updateSequenceNumber: Date.now(),
      lastUpdatedAt: now,
      set: [{ associationType: 'issueIdOrKeys', values: [issueKey] }],
    },
    'atlassian:document': {
      // The graph API only accepts upper-case category values such as DOCUMENT.
      type: { category: 'DOCUMENT' },
      content: { mimeType: 'text/plain', text },
      labels: ['call-context'],
    },
  };
}

// Writes one object to the graph. Never throws: ingestion is a bonus and must
// not make the Jira or Confluence action fail. Returns a short status string
// that the agent can report.
async function ingest(object) {
  try {
    // Prefer the id saved when the connector was connected. Fall back to the
    // GRAPH_CONNECTION_ID setting, for installations where the saved id is
    // not visible to this function.
    const saved = await kvs.get(CONNECTION_KEY);
    const connection =
      saved ||
      (process.env.GRAPH_CONNECTION_ID
        ? { connectionId: process.env.GRAPH_CONNECTION_ID }
        : null);
    if (!connection) {
      console.log('Teamwork Graph ingestion skipped: no saved connection id');
      return 'skipped: connector not connected by an admin';
    }
    const response = await graph.setObjects({
      connectionId: connection.connectionId,
      objects: [object],
    });
    const rejected = response.results && response.results.rejected;
    if (!response.success || (rejected && rejected.length > 0)) {
      console.error('Teamwork Graph rejected object', JSON.stringify(response));
      return 'rejected by Teamwork Graph';
    }
    return 'ingested';
  } catch (error) {
    console.error('Teamwork Graph ingestion failed', error);
    return 'failed';
  }
}

// Adds a product signal to the graph, linked to its Jira issue.
export async function ingestSignal(client, signal) {
  const siteUrl = await getSiteUrl(client);
  const text = [
    `Signal type: ${signal.signalType}`,
    `Severity: ${signal.severity}`,
    `Customer: ${signal.customer}`,
    `Customer impact: ${signal.impact}`,
    `Suggested next step: ${signal.nextStep}`,
  ].join('\n');

  return ingest(
    buildDocument({
      id: `signal-${signal.issueKey}`,
      title: `Customer signal: ${signal.title}`,
      url: `${siteUrl}/browse/${signal.issueKey}`,
      text,
      issueKey: signal.issueKey,
    })
  );
}

// Adds a call brief to the graph, linked to the call epic.
export async function ingestBrief(client, brief) {
  const text = [
    `Customer: ${brief.customer}`,
    `Call date: ${brief.callDate}`,
    `Summary: ${brief.summary}`,
    `Sentiment: ${brief.sentiment}`,
  ].join('\n');

  return ingest(
    buildDocument({
      id: `brief-${brief.epicKey}`,
      title: brief.title,
      url: brief.url,
      text,
      issueKey: brief.epicKey,
    })
  );
}
