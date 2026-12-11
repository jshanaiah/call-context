// route`...` just joins the template. Tests control the world through globals:
//   globalThis.__fakeJira  - client returned by asUser()/asApp()
//   globalThis.__fetch     - implementation of the outbound fetch()
export const route = (strings, ...values) =>
  strings.reduce((out, s, i) => out + s + (i < values.length ? values[i] : ''), '');
export const fetch = async (...args) => {
  if (!globalThis.__fetch) throw new Error('network disabled in tests');
  return globalThis.__fetch(...args);
};
export default {
  asUser: () => globalThis.__fakeJira || {},
  asApp: () => globalThis.__fakeJira || {},
};
