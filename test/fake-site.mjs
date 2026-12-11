// A small stateful fake of the parts of Jira and Confluence the app talks to.
// It understands just enough JQL (labels, text ~, parent, key in) for the
// app's own queries. Every request is logged in `requests` for assertions.
export function createFakeSite({ epics = true, spaces = true } = {}) {
  const issues = new Map(); // key -> { key, fields, props }
  const pages = [];
  const requests = [];
  let counter = 0;

  const json = (data, status = 200) => ({ ok: status < 400, status, json: async () => data, text: async () => JSON.stringify(data) });

  function createIssue(fields) {
    const key = `CC-${++counter}`;
    issues.set(key, { key, fields: { status: { name: 'To Do' }, labels: [], ...fields }, props: {} });
    return key;
  }

  function search(jql) {
    let list = [...issues.values()];
    for (const m of jql.matchAll(/labels = "([^"]+)"/g)) list = list.filter((i) => (i.fields.labels || []).includes(m[1]));
    const text = jql.match(/text ~ "([^"]*)"/);
    if (text) list = list.filter((i) => String(i.fields.summary).toLowerCase().includes(text[1].toLowerCase()));
    if (jql.includes('parent is not EMPTY')) list = list.filter((i) => i.fields.parent);
    const keys = jql.match(/key in \(([^)]*)\)/);
    if (keys) list = list.filter((i) => keys[1].split(',').includes(i.key));
    return list.map((i) => ({ key: i.key, fields: i.fields }));
  }

  const jira = {
    async requestJira(path, opts = {}) {
      const method = opts.method || 'GET';
      const body = opts.body ? JSON.parse(opts.body) : undefined;
      requests.push({ api: 'jira', method, path, body });

      if (path.startsWith('/rest/api/3/project/search')) return json({ values: epics ? [{ key: 'CC' }] : [] });
      if (path.includes('/createmeta/')) {
        return json({ issueTypes: [{ name: 'Epic', hierarchyLevel: 1 }, { name: 'Story' }, { name: 'Bug' }, { name: 'Task' }] });
      }
      if (path === '/rest/api/3/priority') return json([{ name: 'High' }, { name: 'Medium' }, { name: 'Low' }]);
      if (path === '/rest/api/3/serverInfo') return json({ baseUrl: 'https://demo.atlassian.net' });
      if (path.startsWith('/rest/api/3/search/jql')) {
        return json({ issues: search(path.match(/jql=(.*?)&maxResults/)[1]) });
      }
      if (method === 'POST' && path === '/rest/api/3/issue') return json({ key: createIssue(body.fields) }, 201);

      const prop = path.match(/\/issue\/([A-Z]+-\d+)\/properties\/(\w+)/);
      if (prop) {
        const issue = issues.get(prop[1]);
        if (method === 'PUT') { issue.props[prop[2]] = body; return json({}, 200); }
        return issue.props[prop[2]] ? json({ value: issue.props[prop[2]] }) : json({}, 404);
      }
      const comment = path.match(/\/issue\/([A-Z]+-\d+)\/comment/);
      if (comment && method === 'POST') { issues.get(comment[1]).comments = [...(issues.get(comment[1]).comments || []), body.body]; return json({}, 201); }
      if (path.includes('/remotelink')) return json({}, 201);
      const one = path.match(/^\/rest\/api\/3\/issue\/([A-Z]+-\d+)(\?.*)?$/);
      if (one && method === 'PUT') { Object.assign(issues.get(one[1]).fields, body.fields); return json({}, 204); }
      if (one) return json({ key: one[1], fields: issues.get(one[1]).fields });
      throw new Error(`fake site: unhandled ${method} ${path}`);
    },

    async requestConfluence(path, opts = {}) {
      const method = opts.method || 'GET';
      const body = opts.body ? JSON.parse(opts.body) : undefined;
      requests.push({ api: 'confluence', method, path, body });
      if (path.startsWith('/wiki/api/v2/spaces')) return json({ results: spaces ? [{ id: 'S1' }] : [] });
      if (method === 'GET' && path.startsWith('/wiki/api/v2/pages')) {
        const title = decodeURIComponent(path.match(/title=(.*?)&/)[1]);
        const found = pages.find((p) => p.title === title);
        return json({ results: found ? [found] : [], _links: { base: 'https://demo.atlassian.net/wiki' } });
      }
      if (method === 'POST' && path === '/wiki/api/v2/pages') {
        const page = { id: String(pages.length + 1), title: body.title, body: body.body.value, _links: { base: 'https://demo.atlassian.net/wiki', webui: `/spaces/S1/pages/${pages.length + 1}` } };
        pages.push(page);
        return json(page, 200);
      }
      throw new Error(`fake site: unhandled confluence ${method} ${path}`);
    },
  };

  return {
    jira, issues, pages, requests, createIssue,
    install: () => { globalThis.__fakeJira = jira; },
    writes: () => requests.filter((r) => r.method !== 'GET'),
  };
}
