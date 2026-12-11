import { fetch } from '@forge/api';
import { DEMO_CALLS, listDemoCalls } from './demo-data';

// Gong credentials are optional. When they are not set the action runs in
// demo mode with bundled synthetic transcripts, so anyone can try the app.
// Set them with: forge variables set --encrypt GONG_ACCESS_KEY <value> (and
// GONG_ACCESS_SECRET), plus GONG_BASE_URL (for example https://api.gong.io).

function hasGongCredentials() {
  return Boolean(
    process.env.GONG_ACCESS_KEY &&
      process.env.GONG_ACCESS_SECRET &&
      process.env.GONG_BASE_URL
  );
}

// Calls the Gong API with HTTP Basic authentication.
async function gongPost(path, body) {
  const credentials = Buffer.from(
    `${process.env.GONG_ACCESS_KEY}:${process.env.GONG_ACCESS_SECRET}`
  ).toString('base64');

  const response = await fetch(`${process.env.GONG_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`Gong request failed with status ${response.status}`);
  }
  return response.json();
}

// Turns Gong's per-speaker sentences into readable "Name: text" lines.
async function fetchLiveTranscript(callId) {
  const transcripts = await gongPost('/v2/calls/transcript', {
    filter: { callIds: [callId] },
  });
  const details = await gongPost('/v2/calls/extensive', {
    filter: { callIds: [callId] },
    contentSelector: { exposedFields: { parties: true } },
  });

  const call = (details.calls || [])[0];
  const meta = (call && call.metaData) || {};
  const names = {};
  ((call && call.parties) || []).forEach((party) => {
    names[party.speakerId] = party.name || 'Unknown speaker';
  });

  const monologues =
    ((transcripts.callTranscripts || [])[0] || {}).transcript || [];
  const lines = monologues.map((monologue) => {
    const speaker = names[monologue.speakerId] || 'Unknown speaker';
    const text = monologue.sentences.map((sentence) => sentence.text).join(' ');
    return `${speaker}: ${text}`;
  });

  return {
    mode: 'gong',
    callId,
    title: meta.title || callId,
    date: meta.started || 'Not stated',
    transcript: lines.join('\n'),
  };
}

// Action: returns a call transcript from Gong, or from the demo set.
export async function fetchGongTranscript(payload) {
  console.log(`Action fetch-gong-transcript: ${payload.callId}`);
  const callId = String(payload.callId || '').trim();

  if (!hasGongCredentials()) {
    if (!callId || callId.toLowerCase() === 'list') {
      return { mode: 'demo', availableCalls: listDemoCalls() };
    }
    const call = DEMO_CALLS[callId];
    if (!call) {
      return {
        mode: 'demo',
        error: `Unknown demo call "${callId}".`,
        availableCalls: listDemoCalls(),
      };
    }
    return { mode: 'demo', callId, ...call };
  }

  return fetchLiveTranscript(callId);
}
