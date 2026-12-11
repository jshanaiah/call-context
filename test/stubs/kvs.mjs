// In-memory key-value store. Tests reset it with globalThis.__kvs = new Map().
const store = () => (globalThis.__kvs ||= new Map());
export const kvs = {
  get: async (k) => store().get(k),
  set: async (k, v) => { store().set(k, v); },
  delete: async (k) => { store().delete(k); },
};
