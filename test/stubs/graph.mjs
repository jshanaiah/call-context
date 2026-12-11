// Records every setObjects call; tests can set globalThis.__graphResponse.
export const graph = {
  setObjects: async (args) => {
    (globalThis.__graphCalls ||= []).push(args);
    if (globalThis.__graphThrows) throw new Error('graph down');
    return globalThis.__graphResponse || { success: true, results: { rejected: [] } };
  },
};
