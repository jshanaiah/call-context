import api, { route } from '@forge/api';
import { getSiteUrl, ingestBrief, ingestSignal } from './graph';
import { getEvidence, recordEvidence } from './evidence';
import { draftForShippedRequest } from './outreach';

// Label added to every issue this app creates, so the issues are easy to
// find and filter in Jira.
const SIGNAL_LABEL = 'call-context';

// Maps the signal type chosen by the agent to a Jira issue type name.
// Feature requests become Stories, risks become Bugs, the rest are Tasks.
const ISSUE_TYPE_BY_SIGNAL = {
  'feature request': 'Story',
  risk: 'Bug',
};

// Matches a Jira issue key such as PROJ-12.
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9]+-\d+$/;

// Turns the call date the agent supplies into YYYY-MM-DD, so the same call
// always gets the same identity however the date was written. Text that is
// not a date is reduced to a lowercase slug instead.
function normalizeCallDate(rawDate) {
  const text = String(rawDate || 'not-stated').trim();
  const parsed = Date.parse(text);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

// Builds the label that identifies one call, for example
// call-acme-corp-2026-11-10. It is stored on the call epic and searched for
// later, which is how running the same call twice reuses the same epic.
function buildCallLabel(customer, callDate) {
  const customerSlug = String(customer)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `call-${customerSlug}-${normalizeCallDate(callDate)}`;
}

// Escapes text before it is placed inside Confluence storage-format HTML.
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// Removes characters that would break a JQL text search string.
function sanitizeForJql(text) {
  return String(text).replace(/["\\]/g, ' ').trim();
}

// --- Atlassian Document Format (ADF) helpers for Jira descriptions ---------

export function adfHeading(text) {
  return {
    type: 'heading',
    attrs: { level: 3 },
    content: [{ type: 'text', text }],
  };
}

export function adfParagraph(text) {
  return { type: 'paragraph', content: [{ type: 'text', text }] };
}

export function adfQuote(text) {
  return { type: 'blockquote', content: [adfParagraph(text)] };
}

export function adfDoc(blocks) {
  return { type: 'doc', version: 1, content: blocks };
}

// --- Confluence storage-format helpers -------------------------------------

// Converts text with "- item" lines into a bullet list, and other lines into
// paragraphs. Returns a placeholder when the text is empty.
function textToHtml(text) {
  const lines = String(text || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return '<p>Not stated.</p>';
  }
  const bullets = lines.filter((line) => /^[-•]\s+/.test(line));
  if (bullets.length === lines.length) {
    const items = lines.map(
      (line) => `<li>${escapeHtml(line.replace(/^[-•]\s+/, ''))}</li>`
    );
    return `<ul>${items.join('')}</ul>`;
  }
  return lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('');
}

// Renders an issue key as a link to the issue, or as plain text when it is not
// an issue key or the site URL is unknown. A plain link, unlike a Jira macro,
// can also be read by search and by AI tools.
export function issueLink(key, siteUrl) {
  if (!ISSUE_KEY_PATTERN.test(key)) {
    return escapeHtml(key);
  }
  return siteUrl
    ? `<a href="${siteUrl}/browse/${key}">${key}</a>`
    : escapeHtml(key);
}

// Converts lines of "TYPE | title | ISSUE-KEY | quote" into an HTML table.
function signalsToTable(signals, siteUrl) {
  const rows = String(signals || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split('|').map((cell) => cell.trim()));

  if (rows.length === 0) {
    return '<p>No signals found.</p>';
  }
  const header =
    '<tr><th>Type</th><th>Signal</th><th>Jira issue</th><th>Evidence</th></tr>';
  const body = rows
    .map(
      ([type = '', title = '', key = '', ...quote]) =>
        `<tr><td>${escapeHtml(type)}</td><td>${escapeHtml(title)}</td>` +
        `<td>${issueLink(key, siteUrl)}</td>` +
        `<td><em>${escapeHtml(quote.join(' | '))}</em></td></tr>`
    )
    .join('');
  return `<table><tbody>${header}${body}</tbody></table>`;
}

// --- Jira helpers ----------------------------------------------------------

// Finds the first project the current user can see that supports epics, and
// returns its key together with the name of its epic issue type. Epics are
// the issue type at hierarchy level 1; not every project has one (service
// projects, for example), so each project is checked in turn.
async function findEpicTarget(client) {
  const response = await client
    .requestJira(route`/rest/api/3/project/search?maxResults=50`);
  const data = await response.json();
  const projects = data.values || [];

  for (const project of projects) {
    const metaResponse = await client
      .requestJira(
        route`/rest/api/3/issue/createmeta/${project.key}/issuetypes`
      );
    if (!metaResponse.ok) {
      continue;
    }
    const meta = await metaResponse.json();
    const issueTypes = meta.issueTypes || meta.values || [];
    const epicType = issueTypes.find((type) => type.hierarchyLevel === 1);
    if (epicType) {
      return { projectKey: project.key, epicTypeName: epicType.name };
    }
  }
  return null;
}

// Creates a Jira issue and returns the parsed response. Returns the raw
// response too, so callers can retry with a simpler payload on failure.
async function postIssue(client, fields) {
  const response = await client.requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields }),
  });
  return { ok: response.ok, data: await response.json() };
}

// Action: creates the epic that groups all signals from one call.
export async function createCallEpicWith(client, payload) {
  const target = await findEpicTarget(client);
  if (!target) {
    // Return a clear result instead of throwing, so the agent reports the
    // problem to the user rather than retrying the same failing call.
    return {
      error:
        'No Jira project on this site supports epics. Do not retry. Tell the user to create a software project with epics enabled.',
    };
  }

  // If this call was already analysed, reuse its epic instead of creating a
  // second one.
  const callLabel = buildCallLabel(payload.customer, payload.callDate);
  const existingJql = `labels = "${callLabel}" AND labels = "${SIGNAL_LABEL}" ORDER BY created ASC`;
  const existingResponse = await client
    .requestJira(
      route`/rest/api/3/search/jql?jql=${existingJql}&maxResults=1&fields=summary`
    );
  const existing = await existingResponse.json();
  if (existing.issues && existing.issues.length > 0) {
    return { epicKey: existing.issues[0].key, reused: true };
  }

  const description = adfDoc([
    adfHeading('Customer'),
    adfParagraph(payload.customer),
    adfHeading('Call date'),
    adfParagraph(payload.callDate || 'Not stated'),
    adfHeading('Call summary'),
    adfParagraph(payload.summary),
  ]);

  // Epics are containers, not urgent work, so give them a middling priority
  // instead of the site default, which is often the highest.
  const epicFields = {
    project: { key: target.projectKey },
    summary: payload.title,
    issuetype: { name: target.epicTypeName },
    labels: [SIGNAL_LABEL, callLabel],
    description,
  };
  const epicPriority = await pickPriorityName(client, 'medium');
  if (epicPriority) {
    epicFields.priority = { name: epicPriority };
  }

  let result = await postIssue(client, epicFields);
  // Retry without the priority if the project does not accept one.
  if (!result.ok && epicFields.priority) {
    delete epicFields.priority;
    result = await postIssue(client, epicFields);
  }
  if (!result.ok) {
    return {
      error: `Epic creation failed: ${JSON.stringify(result.data)}. Do not retry. Report this error to the user.`,
    };
  }
  return { epicKey: result.data.key, reused: false };
}

// Action: searches Jira for issues whose text matches the keywords. Each
// word is searched on its own, because Jira's text search needs every word of
// a phrase to appear in the same issue, so "Azure AD SSO" misses an issue that
// only says "SAML SSO via Okta". Issues that match more of the words come
// first.
const SEARCH_STOP_WORDS = new Set(['and', 'the', 'for', 'with', 'via', 'from', 'that', 'this']);

export async function findSimilarIssuesWith(client, payload) {
  const words = [
    ...new Set(
      sanitizeForJql(payload.keywords)
        .toLowerCase()
        .split(/[\s,]+/)
        .filter((word) => word.length >= 3 && !SEARCH_STOP_WORDS.has(word))
    ),
  ].slice(0, 5);

  const hits = new Map();
  for (const word of words) {
    const jql = `text ~ "${word}" AND labels = "${SIGNAL_LABEL}" ORDER BY created DESC`;
    const response = await client
      .requestJira(
        route`/rest/api/3/search/jql?jql=${jql}&maxResults=5&fields=summary,status,parent`
      );
    const data = await response.json();
    for (const issue of data.issues || []) {
      const entry = hits.get(issue.key) || {
        key: issue.key,
        summary: issue.fields.summary,
        status: issue.fields.status.name,
        epic: issue.fields.parent ? issue.fields.parent.key : null,
        count: 0,
      };
      entry.count += 1;
      hits.set(issue.key, entry);
    }
  }

  const matches = [...hits.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
    .map(({ count, ...match }) => match);
  return { matches };
}

// Action: records that another customer raised the same signal.
export async function addEvidenceToIssueWith(client, payload) {
  // If this call's evidence is already on the issue, do nothing. This keeps
  // re-running the same call from posting the same comment again.
  const existing = await getEvidence(client, payload.issueKey);
  const alreadyRecorded = existing.some(
    (record) => record.callEpic === payload.callReference
  );
  if (alreadyRecorded) {
    return { issueKey: payload.issueKey, updated: false, alreadyRecorded: true };
  }

  const comment = adfDoc([
    adfParagraph(
      `Raised again by ${payload.customer} (call ${payload.callReference}).`
    ),
    adfQuote(payload.quote),
  ]);

  const response = await client
    .requestJira(route`/rest/api/3/issue/${payload.issueKey}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: comment }),
    });
  if (!response.ok) {
    throw new Error(`Adding evidence failed: ${await response.text()}`);
  }
  // Keep a structured copy of the evidence for the issue panel and reports.
  const evidence = await recordEvidence(client, {
    issueKey: payload.issueKey,
    customer: payload.customer,
    signalType: existing.length ? existing[0].signalType : undefined,
    severity: existing.length ? existing[0].severity : undefined,
    quote: payload.quote,
    callEpic: payload.callReference,
  });
  return { issueKey: payload.issueKey, updated: true, evidence };
}

// Names of the issue types a project can create, used so the app only asks
// for a Story or Bug when the project actually has one.
async function getIssueTypeNames(client, projectKey) {
  const response = await client.requestJira(
    route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`
  );
  if (!response.ok) {
    return [];
  }
  const meta = await response.json();
  return (meta.issueTypes || meta.values || []).map((type) => type.name);
}

// Priority names to try for each severity, best match first. Sites name their
// priorities differently, so the first one that exists is used.
const PRIORITY_CANDIDATES = {
  high: ['High', 'Highest'],
  medium: ['Medium', 'Normal'],
  low: ['Low', 'Minor', 'Lowest'],
};

// Maps a severity to a priority name that exists on this site. Returns null
// when none match, so the issue falls back to the project default.
async function pickPriorityName(client, severity) {
  const response = await client.requestJira(route`/rest/api/3/priority`);
  if (!response.ok) {
    return null;
  }
  const available = (await response.json()).map((priority) => priority.name);
  const wanted = PRIORITY_CANDIDATES[String(severity).toLowerCase()] || [];
  return wanted.find((name) => available.includes(name)) || null;
}

// Action: creates one Jira issue for a product signal under the call epic.
export async function createSignalIssueWith(client, payload) {
  // Issues live in the same project as their epic.
  const projectKey = payload.epicKey.split('-')[0];
  const wantedType =
    ISSUE_TYPE_BY_SIGNAL[String(payload.signalType).toLowerCase()] || 'Task';
  const availableTypes = await getIssueTypeNames(client, projectKey);
  const issueType = availableTypes.includes(wantedType) ? wantedType : 'Task';
  const priorityName = await pickPriorityName(client, payload.severity);

  const description = adfDoc([
    adfHeading('Signal'),
    adfParagraph(`${payload.signalType} from ${payload.customer}`),
    adfHeading('Customer impact'),
    adfParagraph(payload.impact),
    adfHeading('Evidence from the call'),
    adfQuote(payload.quote),
    adfHeading('Suggested next step'),
    adfParagraph(payload.nextStep),
  ]);

  const fields = {
    project: { key: projectKey },
    summary: payload.title,
    issuetype: { name: issueType },
    parent: { key: payload.epicKey },
    labels: [SIGNAL_LABEL],
    description,
  };
  if (priorityName) {
    fields.priority = { name: priorityName };
  }

  let result = await postIssue(client, fields);

  // Some projects hide the priority field. Retry without it, but keep the
  // issue type, so a type problem is never mistaken for a priority problem.
  if (!result.ok && fields.priority) {
    delete fields.priority;
    result = await postIssue(client, fields);
  }
  if (!result.ok) {
    throw new Error(`Issue creation failed: ${JSON.stringify(result.data)}`);
  }
  // Keep a structured copy of the evidence for the issue panel and reports.
  const evidence = await recordEvidence(client, {
    issueKey: result.data.key,
    customer: payload.customer,
    signalType: payload.signalType,
    severity: payload.severity,
    quote: payload.quote,
    callEpic: payload.epicKey,
  });

  // Publish the derived signal to the Teamwork Graph, linked to the issue.
  const teamworkGraph = await ingestSignal(client, {
    issueKey: result.data.key,
    title: payload.title,
    signalType: payload.signalType,
    severity: payload.severity,
    customer: payload.customer,
    impact: payload.impact,
    nextStep: payload.nextStep,
  });

  return { issueKey: result.data.key, issueType, evidence, teamworkGraph };
}

// Action: creates the structured Confluence call brief.
export async function createCallBriefWith(client, payload) {
  // The v2 pages API needs a space id, so use the first space the user sees.
  const spacesResponse = await client
    .requestConfluence(route`/wiki/api/v2/spaces?limit=1`);
  const spaces = await spacesResponse.json();
  if (!spaces.results || spaces.results.length === 0) {
    throw new Error('No Confluence space is available to create a page in.');
  }

  // The page title is built from the customer and date, so the agent does not
  // have to supply one (Forge actions allow at most 10 inputs).
  const title = `Call brief: ${payload.customer} - ${normalizeCallDate(payload.callDate)}`;

  // If a brief with this title already exists, return it instead of creating
  // a duplicate page.
  const spaceId = spaces.results[0].id;
  const existingPages = await (
    await client
      .requestConfluence(
        route`/wiki/api/v2/pages?title=${title}&space-id=${spaceId}&limit=1`
      )
  ).json();
  if (existingPages.results && existingPages.results.length > 0) {
    const page = existingPages.results[0];
    const pageLinks = page._links || {};
    const baseUrl = (existingPages._links && existingPages._links.base) || '';
    return {
      pageId: page.id,
      link: pageLinks.webui ? `${baseUrl}${pageLinks.webui}` : null,
      alreadyExisted: true,
    };
  }

  const siteUrl = await getSiteUrl(client);
  const body =
    '<ac:structured-macro ac:name="info"><ac:rich-text-body>' +
    `<p><strong>Customer:</strong> ${escapeHtml(payload.customer)} | ` +
    `<strong>Call date:</strong> ${escapeHtml(payload.callDate || 'Not stated')} | ` +
    `<strong>Call epic:</strong> ${issueLink(payload.epicKey, siteUrl)}</p>` +
    '</ac:rich-text-body></ac:structured-macro>' +
    '<h2>Summary</h2>' +
    textToHtml(payload.summary) +
    '<h2>Customer sentiment</h2>' +
    textToHtml(payload.sentiment) +
    '<h2>Participants</h2>' +
    textToHtml(payload.participants) +
    '<h2>Product signals</h2>' +
    signalsToTable(payload.signals, siteUrl) +
    '<h2>Competitors mentioned</h2>' +
    textToHtml(payload.competitors) +
    '<h2>Action items</h2>' +
    textToHtml(payload.actionItems) +
    '<h2>Open questions</h2>' +
    textToHtml(payload.openQuestions);

  const response = await client
    .requestConfluence(route`/wiki/api/v2/pages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        spaceId: spaces.results[0].id,
        status: 'current',
        title,
        body: { representation: 'storage', value: body },
      }),
    });

  const data = await response.json();
  if (!response.ok) {
    throw new Error(`Confluence page creation failed: ${JSON.stringify(data)}`);
  }

  const links = data._links || {};
  const pageUrl = links.base && links.webui ? links.base + links.webui : null;

  // Link the epic back to the page so the brief is one click from Jira.
  if (pageUrl) {
    await client
      .requestJira(route`/rest/api/3/issue/${payload.epicKey}/remotelink`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          object: { url: pageUrl, title },
        }),
      });
  }

  // Publish the derived brief to the Teamwork Graph, linked to the epic.
  const teamworkGraph = await ingestBrief(client, {
    title,
    url: pageUrl || `${links.base}/pages/${data.id}`,
    customer: payload.customer,
    callDate: payload.callDate || 'Not stated',
    summary: payload.summary,
    sentiment: payload.sentiment,
    epicKey: payload.epicKey,
  });

  return { pageId: data.id, link: pageUrl, teamworkGraph };
}

// Action entry points. Rovo actions run as the invoking user; the call
// pipeline calls the *With functions directly with the app client instead.
export const createCallEpic = (payload) => createCallEpicWith(api.asUser(), payload);
export const findSimilarIssues = (payload) => findSimilarIssuesWith(api.asUser(), payload);
// Adds the evidence, then, if the issue has already shipped, drafts a follow-up
// for this account as a Jira comment (a draft only: nothing is ever sent). The
// result says whether a draft was written so the agent can tell the user.
export const addEvidenceToIssue = async (payload) => {
  const client = api.asUser();
  const result = await addEvidenceToIssueWith(client, payload);
  let followUpDrafted = false;
  if (result.updated) {
    try {
      followUpDrafted = await draftForShippedRequest(
        client,
        payload.issueKey,
        payload.customer,
        payload.quote
      );
    } catch (error) {
      // The evidence is already saved, so a failed draft must not fail the action.
      console.error('Shipped follow-up draft failed', error);
    }
  }
  return { ...result, followUpDrafted };
};
export const createSignalIssue = (payload) => createSignalIssueWith(api.asUser(), payload);
export const createCallBrief = (payload) => createCallBriefWith(api.asUser(), payload);
