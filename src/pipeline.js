import api from '@forge/api';
import { Queue } from '@forge/events';
import { timingSafeEqual } from 'crypto';
import { fetchGongTranscript } from './gong';
import { askModel } from './llm';
import { draftForShippedRequest } from './outreach';
import {
  addEvidenceToIssueWith,
  createCallBriefWith,
  createCallEpicWith,
  createSignalIssueWith,
  findSimilarIssuesWith,
} from './index';

// Jobs are queued by the web trigger and processed by the consumer below, so
// the web trigger can answer immediately while the slower analysis runs.
const queue = new Queue({ key: 'call-processing' });

// Header that must carry the shared secret on every request.
const SECRET_HEADER = 'x-call-context-secret';

// Most signals created for one call, as in the Rovo agent flow.
const MAX_SIGNALS = 6;

// Builds the response object a Forge web trigger must return.
function reply(statusCode, body) {
  return {
    statusCode,
    headers: { 'Content-Type': ['application/json'] },
    body: JSON.stringify(body),
  };
}

// Reads one request header regardless of case or array wrapping.
function getHeader(request, name) {
  const headers = request.headers || {};
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
  const value = key ? headers[key] : undefined;
  return Array.isArray(value) ? value[0] : value;
}

// Compares two strings without leaking where they differ.
function secretsMatch(provided, expected) {
  const a = Buffer.from(String(provided || ''));
  const b = Buffer.from(String(expected || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

// Pulls the call id out of the request body. Accepts a plain { callId } and
// the nested shape a Gong webhook is expected to use.
function extractCallId(body) {
  return (
    body.callId ||
    (body.callData && body.callData.metaData && body.callData.metaData.id) ||
    null
  );
}

// Web trigger: called by Gong (or a test) when a call has finished. It checks
// the shared secret, queues the call and returns straight away. It fails
// closed: with no secret configured, every request is refused.
export async function onCallCompleted(request) {
  const expected = process.env.WEBHOOK_SECRET;
  if (!expected || !secretsMatch(getHeader(request, SECRET_HEADER), expected)) {
    return reply(401, { error: 'Unauthorized' });
  }

  let body;
  try {
    body = JSON.parse(request.body || '{}');
  } catch (error) {
    return reply(400, { error: 'Body must be JSON' });
  }

  const callId = extractCallId(body);
  if (!callId) {
    return reply(400, { error: 'Missing callId' });
  }

  await queue.push({ body: { callId: String(callId) } });
  console.log(`Call completed: queued ${callId}`);
  return reply(202, { status: 'queued', callId: String(callId) });
}

// Lower-cases and collapses whitespace so quotes can be compared reliably.
function normalise(text) {
  return String(text)
    .toLowerCase()
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

// Turns a list of strings into "- item" lines, or an empty string.
function bullets(items) {
  return (items || []).map((item) => `- ${item}`).join('\n');
}

// Asks the model to analyse a transcript and return structured JSON.
export async function analyseTranscript(call) {
  const prompt =
    'You analyse customer call transcripts. Return ONLY a JSON object, with ' +
    'no commentary and no code fences, in exactly this shape:\n' +
    '{"customer": string, "callDate": string, "title": string, ' +
    '"summary": string, "sentiment": string, "participants": [string], ' +
    '"competitors": [string], "openQuestions": [string], ' +
    '"actionItems": [string], "signals": [{"title": string, ' +
    '"type": "feature request" | "objection" | "competitor mention" | "risk", ' +
    '"severity": "High" | "Medium" | "Low", "impact": string, ' +
    '"quote": string, "nextStep": string, "keywords": string}]}\n' +
    'Rules: "customer" is the customer company name. "summary" is 3 to 5 ' +
    'sentences. "sentiment" is Positive, Neutral or Negative followed by one ' +
    'sentence of reasoning. Each participant is "Name, role". Each signal ' +
    '"quote" MUST be copied word for word from the transcript. "keywords" is ' +
    'up to five single search words for the signal, including synonyms and ' +
    'common abbreviations (for example "audit log trail history"). A signal ' +
    'must be something the product team can act on: a feature request, an ' +
    'objection, a competitor, or a risk to the account. Do NOT create signals ' +
    'for requests made to the sales rep, such as sending a timeline or ' +
    'scheduling a follow-up; list those in actionItems instead. ' +
    'Use "Not stated" when a value is not in the transcript.\n\n' +
    `Call title: ${call.title}\nCall date: ${call.date}\n\n` +
    `Transcript:\n${call.transcript}`;

  const text = await askModel(prompt);
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end === -1) {
    throw new Error('The model did not return JSON');
  }
  return JSON.parse(text.slice(start, end + 1));
}

// Finds an existing signal issue that is the same request as a new signal.
// Each keyword is searched on its own, because a plain text search misses
// wording differences such as "audit trail" and "audit log". The candidates
// are ranked by how many keywords they match, then the model decides whether
// any of them is really the same request. Returns null when none is.
async function findMatch(client, signal) {
  const words = [
    ...new Set(
      String(signal.keywords || signal.title)
        .toLowerCase()
        .split(/[\s,]+/)
        .filter((word) => word.length >= 3)
    ),
  ].slice(0, 5);

  const hits = new Map();
  for (const word of words) {
    const found = await findSimilarIssuesWith(client, { keywords: word });
    for (const candidate of found.matches) {
      // Signal issues have a parent epic; epics themselves are never matches.
      if (!candidate.epic) {
        continue;
      }
      const entry = hits.get(candidate.key) || { ...candidate, count: 0 };
      entry.count += 1;
      hits.set(candidate.key, entry);
    }
  }

  const candidates = [...hits.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  if (candidates.length === 0) {
    return null;
  }

  const list = candidates.map((c) => `${c.key}: ${c.summary}`).join('\n');
  const answer = await askModel(
    'An existing Jira issue is the same as a new customer signal only if ' +
      'both ask for the same capability or describe the same problem. ' +
      `New signal: "${signal.title}". ${signal.impact}\n` +
      `Existing issues:\n${list}\n` +
      'Reply with only the key of the existing issue that is the same ' +
      'request, or the word NONE.'
  );
  const chosen = (answer.match(/[A-Z][A-Z0-9]+-\d+/) || [])[0];
  return candidates.find((c) => c.key === chosen) || null;
}

// Creates the epic, the signal issues and the brief for one analysed call.
export async function runPipeline(client, call, analysis) {
  const customer = analysis.customer;
  if (!customer) {
    throw new Error('The analysis did not identify a customer');
  }
  const callDate = analysis.callDate || call.date;

  const epic = await createCallEpicWith(client, {
    title: analysis.title || `${customer} - ${call.title}`,
    customer,
    callDate,
    summary: analysis.summary,
  });
  if (epic.error) {
    throw new Error(epic.error);
  }

  // A reused epic means this call was already processed. The model does not
  // extract exactly the same signals every time, so processing it again would
  // create new issues. Stop here, which also makes webhook retries safe.
  if (epic.reused) {
    console.log(`Call already processed under ${epic.epicKey}, nothing to do`);
    return { epicKey: epic.epicKey, reused: true, outcomes: ['already processed'] };
  }

  // Keep only signals whose quote really appears in the transcript.
  const transcript = normalise(call.transcript);
  const signals = (analysis.signals || [])
    .filter((signal) => {
      const genuine = signal.quote && transcript.includes(normalise(signal.quote));
      if (!genuine) {
        console.log(`Dropped signal with a quote not in the transcript: ${signal.title}`);
      }
      return genuine;
    })
    .slice(0, MAX_SIGNALS);

  const lines = [];
  const outcomes = [];
  for (const signal of signals) {
    const match = await findMatch(client, signal);

    let issueKey;
    if (match) {
      const added = await addEvidenceToIssueWith(client, {
        issueKey: match.key,
        customer,
        quote: signal.quote,
        callReference: epic.epicKey,
      });
      issueKey = match.key;
      // If the matched issue has already shipped, tell the rep right away by
      // drafting a follow-up for this account (a draft comment, never sent).
      const shipped =
        added.updated &&
        (await draftForShippedRequest(client, issueKey, customer, signal.quote));
      outcomes.push(
        shipped
          ? `${issueKey} matched (already shipped, follow-up drafted)`
          : `${issueKey} matched`
      );
    } else {
      const created = await createSignalIssueWith(client, {
        epicKey: epic.epicKey,
        title: signal.title,
        signalType: signal.type,
        severity: signal.severity,
        customer,
        impact: signal.impact,
        quote: signal.quote,
        nextStep: signal.nextStep,
      });
      issueKey = created.issueKey;
      outcomes.push(`${issueKey} created`);
    }
    lines.push(`${signal.type} | ${signal.title} | ${issueKey} | ${signal.quote}`);
  }

  const brief = await createCallBriefWith(client, {
    customer,
    callDate,
    participants: bullets(analysis.participants),
    summary: analysis.summary,
    sentiment: analysis.sentiment,
    signals: lines.join('\n'),
    competitors: bullets(analysis.competitors),
    actionItems: bullets(analysis.actionItems),
    openQuestions: bullets(analysis.openQuestions),
    epicKey: epic.epicKey,
  });

  return { epicKey: epic.epicKey, reused: epic.reused, outcomes, brief: brief.link };
}

// Queue consumer: fetches, analyses and records one call. It runs as the app,
// because there is no signed-in user behind a webhook.
export async function processCall(event) {
  const { callId } = event.body || event.payload;
  console.log(`Processing call ${callId}`);

  const call = await fetchGongTranscript({ callId });
  if (call.error || !call.transcript) {
    console.error(`No transcript for call ${callId}: ${call.error || 'empty'}`);
    return;
  }

  try {
    const analysis = await analyseTranscript(call);
    const result = await runPipeline(api.asApp(), call, analysis);
    console.log(`Processed call ${callId}: ${JSON.stringify(result)}`);
  } catch (error) {
    console.error(`Processing call ${callId} failed`, error);
  }
}
