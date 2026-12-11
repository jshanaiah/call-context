// Synthetic account data that stands in for a CRM such as Salesforce.
// In a real deployment this lookup would call the CRM instead.
const ACCOUNTS = [
  { name: 'Acme Corp', arr: 240000, tier: 'Enterprise', renewal: '2027-03-01' },
  { name: 'Brightwave Analytics', arr: 120000, tier: 'Mid-market', renewal: '2027-01-15' },
  { name: 'Northstar Logistics', arr: 480000, tier: 'Enterprise', renewal: '2026-12-31' },
  { name: 'Vertex Mining', arr: 520000, tier: 'Enterprise', renewal: '2027-06-30' },
  { name: 'Orion Foods', arr: 90000, tier: 'Mid-market', renewal: '2027-05-31' },
  { name: 'Helix Biotech', arr: 150000, tier: 'Mid-market', renewal: '2027-04-30' },
  { name: 'Cobalt Retail', arr: 300000, tier: 'Enterprise', renewal: '2027-02-15' },
  { name: 'Summit Freight', arr: 360000, tier: 'Enterprise', renewal: '2027-05-15' },
  { name: 'Harbor Insurance', arr: 200000, tier: 'Enterprise', renewal: '2027-07-31' },
  { name: 'Pinecrest Health', arr: 280000, tier: 'Enterprise', renewal: '2027-08-31' },
];

// Returns the account whose name matches the given customer name, ignoring
// case. Unknown customers get a zero-value placeholder so callers never fail.
export function lookupAccount(customerName) {
  const wanted = String(customerName || '').trim().toLowerCase();
  const match = ACCOUNTS.find(
    (account) =>
      wanted &&
      (account.name.toLowerCase().includes(wanted) ||
        wanted.includes(account.name.toLowerCase()))
  );
  return (
    match || {
      name: String(customerName || 'Unknown'),
      arr: 0,
      tier: 'Unknown',
      renewal: 'Unknown',
    }
  );
}

// Normalises an account name for use inside a storage key.
export function accountKey(name) {
  return String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-');
}
