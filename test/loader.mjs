// Test-only module hooks. They let Node import the Forge source unchanged:
//  1. extensionless relative imports ("./accounts") get ".js" appended;
//  2. @forge/* packages are swapped for tiny in-memory stubs.
const STUBS = {
  '@forge/api': 'api.mjs',
  '@forge/events': 'events.mjs',
  '@forge/llm': 'llm.mjs',
  '@forge/kvs': 'kvs.mjs',
  '@forge/teamwork-graph': 'graph.mjs',
};

export async function resolve(specifier, context, nextResolve) {
  if (STUBS[specifier]) {
    return { url: new URL(`./stubs/${STUBS[specifier]}`, import.meta.url).href, shortCircuit: true };
  }
  if (specifier.startsWith('./') && !/\.\w+$/.test(specifier)) {
    return nextResolve(`${specifier}.js`, context);
  }
  return nextResolve(specifier, context);
}
