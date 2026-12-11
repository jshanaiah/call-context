import api, { route } from '@forge/api';
import { getEvidence, getIndexedIssues, summarise } from './evidence';
import { ingestSignal } from './graph';

// Action: writes every existing signal issue to the Teamwork Graph. Useful
// after connecting the connector, because signals are otherwise only written
// at the moment they are created. Only derived data is sent, as in the normal
// flow: no quotes and no transcripts.
export async function syncTeamworkGraph() {
  console.log('Action sync-teamwork-graph');
  const client = api.asUser();
  const issueKeys = await getIndexedIssues(client);
  const result = { issuesChecked: issueKeys.length, statuses: {} };

  for (const issueKey of issueKeys) {
    const records = await getEvidence(client, issueKey);
    if (records.length === 0) {
      continue;
    }

    const issueResponse = await client.requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=summary`
    );
    const issue = await issueResponse.json();
    const totals = summarise(records);
    const latest = records[records.length - 1];

    const status = await ingestSignal(client, {
      issueKey,
      title: issue.fields.summary,
      signalType: latest.signalType,
      severity: latest.severity,
      customer: [...new Set(records.map((record) => record.customer))].join(', '),
      impact: `${totals.accounts} accounts, ${totals.calls} calls, $${totals.arr.toLocaleString('en-US')} annual revenue at stake.`,
      nextStep: 'See the Jira issue for details.',
    });
    result.statuses[status] = (result.statuses[status] || 0) + 1;
  }
  return result;
}
