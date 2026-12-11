import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { askModel } from './llm';
import { adfDoc, adfHeading, adfParagraph } from './index';
import { getEvidence } from './evidence';

// Status names that mean the work has shipped.
const DONE_STATUSES = ['Done', 'Released', 'Closed', 'Resolved'];

// Fixed-template draft used when the model is unavailable.
function templateDraft(customer, issueSummary, quote) {
  return (
    `Hi ${customer} team,\n\n` +
    `On our recent call you told us: "${quote}". ` +
    `I wanted to let you know that "${issueSummary}" has now shipped.\n\n` +
    'Happy to walk you through it whenever suits you.'
  );
}

// Asks the model for a short, personal follow-up that quotes the customer.
async function draftFollowUp(customer, issueSummary, quote) {
  try {
    const text = await askModel(
      'Write a short, warm follow-up email (under 110 words) from a ' +
        `sales rep to the ${customer} team. A feature they asked for has ` +
        `shipped: "${issueSummary}". Quote their own words from the call: ` +
        `"${quote}". Offer a short walkthrough. Do not invent details ` +
        'about the feature beyond its title. Return only the email body.'
    );
    return text.trim() ? text : templateDraft(customer, issueSummary, quote);
  } catch (error) {
    console.error('Draft model call failed, using template', error);
    return templateDraft(customer, issueSummary, quote);
  }
}

// Called when a new customer asks for something that is already shipped. The
// normal trigger above only fires on the move to Done, so this account would
// otherwise never hear that its request is already available. Writes one
// follow-up draft for this account as a Jira comment. Like the trigger, it only
// drafts: nothing is ever sent. Returns true when a draft was written.
export async function draftForShippedRequest(client, issueKey, customer, quote) {
  const response = await client.requestJira(
    route`/rest/api/3/issue/${issueKey}?fields=summary,status`
  );
  if (!response.ok) {
    return false;
  }
  const issue = await response.json();
  if (!DONE_STATUSES.includes(issue.fields.status && issue.fields.status.name)) {
    return false;
  }

  const draft = await draftFollowUp(customer, issue.fields.summary, quote);
  const blocks = [
    adfHeading(`Already shipped: follow-up draft for ${customer} (review before sending)`),
    adfParagraph(
      `${customer} just asked for this on a call, but ${issueKey} is already done. Draft only: nothing has been sent.`
    ),
  ];
  draft
    .split(/\n\s*\n/)
    .forEach((paragraph) => blocks.push(adfParagraph(paragraph.trim())));

  await client.requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body: adfDoc(blocks) }),
  });
  return true;
}

// Trigger: runs on every issue update. When an issue with customer evidence
// moves to a done status, it writes follow-up drafts as a Jira comment. It
// only drafts: nothing is ever sent to a customer.
export async function onIssueUpdated(event) {
  const statusChange = ((event.changelog && event.changelog.items) || []).find(
    (item) => item.field === 'status'
  );
  if (!statusChange || !DONE_STATUSES.includes(statusChange.toString)) {
    console.log(
      `Outreach: ${event.issue && event.issue.key} update ignored, not a move to a done status`
    );
    return;
  }

  const issueKey = event.issue.key;
  const records = await getEvidence(api.asApp(), issueKey);
  console.log(`Outreach: ${issueKey} done, ${records.length} evidence record(s)`);
  if (records.length === 0) {
    return;
  }

  // Only draft once per issue, even if it is reopened and closed again.
  const flagKey = `outreach:${issueKey}`;
  if (await kvs.get(flagKey)) {
    console.log(`Outreach: ${issueKey} already drafted, skipping`);
    return;
  }

  const issueResponse = await api
    .asApp()
    .requestJira(route`/rest/api/3/issue/${issueKey}?fields=summary`);
  const issue = await issueResponse.json();
  const issueSummary = issue.fields.summary;

  // One draft per account, using that account's most recent quote.
  const latestByCustomer = new Map();
  records.forEach((record) => latestByCustomer.set(record.customer, record));

  const blocks = [
    adfHeading('Customer follow-up drafts (review before sending)'),
    adfParagraph(
      `${issueKey} has shipped. These accounts asked for it. Drafts only: nothing has been sent.`
    ),
  ];
  for (const [customer, record] of latestByCustomer) {
    const draft = await draftFollowUp(customer, issueSummary, record.quote);
    blocks.push(adfHeading(customer));
    draft
      .split(/\n\s*\n/)
      .forEach((paragraph) => blocks.push(adfParagraph(paragraph.trim())));
  }

  await api
    .asApp()
    .requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: adfDoc(blocks) }),
    });
  await kvs.set(flagKey, { draftedAt: new Date().toISOString() });
  console.log(`Outreach: ${issueKey} drafts posted for ${latestByCustomer.size} account(s)`);
}
