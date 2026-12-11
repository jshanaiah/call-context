import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  DynamicTable,
  EmptyState,
  Inline,
  Lozenge,
  Stack,
  Text,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// Column headings for the evidence table.
const HEAD = {
  cells: [
    { key: 'customer', content: 'Customer' },
    { key: 'tier', content: 'Tier' },
    { key: 'arr', content: 'Annual revenue' },
    { key: 'quote', content: 'What they said' },
  ],
};

// Formats a number as US dollars.
function money(value) {
  return `$${Number(value).toLocaleString('en-US')}`;
}

const App = () => {
  const context = useProductContext();
  const [data, setData] = useState(null);

  // Load the evidence once the issue key is known.
  useEffect(() => {
    if (!context) {
      return;
    }
    const issueKey = context.extension.issue.key;
    invoke('getEvidence', { issueKey }).then(setData);
  }, [context]);

  if (!data) {
    return <Text>Loading customer evidence...</Text>;
  }
  if (data.records.length === 0) {
    return (
      <EmptyState
        header="No customer evidence yet"
        description="Analyze a call transcript with the Call Context agent and any matching signal will show up here."
      />
    );
  }

  const rows = data.records.map((record) => ({
    key: `${record.customer}-${record.callEpic}`,
    cells: [
      { key: 'customer', content: record.customer },
      { key: 'tier', content: record.tier },
      { key: 'arr', content: money(record.arr) },
      { key: 'quote', content: `"${record.quote}"` },
    ],
  }));

  return (
    <Stack space="space.150">
      <Inline space="space.100">
        <Lozenge appearance="inprogress" isBold>
          {`${data.totals.accounts} accounts`}
        </Lozenge>
        <Lozenge appearance="default" isBold>
          {`${data.totals.calls} calls`}
        </Lozenge>
        <Lozenge appearance="removed" isBold>
          {`${money(data.totals.arr)} at stake`}
        </Lozenge>
      </Inline>
      <DynamicTable head={HEAD} rows={rows} />
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
