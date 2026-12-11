import api from '@forge/api';
import Resolver from '@forge/resolver';
import { getEvidence, summarise } from './evidence';

const resolver = new Resolver();

// Returns the customer evidence recorded for one issue, with totals.
resolver.define('getEvidence', async ({ payload }) => {
  const records = await getEvidence(api.asUser(), payload.issueKey);
  console.log(`Panel: loaded ${records.length} evidence record(s) for ${payload.issueKey}`);
  return { records, totals: summarise(records) };
});

export const handler = resolver.getDefinitions();
