# Call Context

A Rovo agent, built on Atlassian Forge, that turns customer call transcripts into Jira work with the revenue attached. Made for Atlassian Codegeist 2026 (Apps for Business Teams, bonus prize: Best Agents).

**Demo video:** https://youtu.be/1K0zrV-i3Bs

## What it does

You give the agent a call transcript. After you confirm each step, it creates one Jira epic for the call, one issue for every product signal (with the customer's exact words), and a Confluence call brief. When another customer asks for the same thing in different words, the quote is added to the existing issue instead of starting a duplicate. A Customer evidence panel on each issue shows the accounts, the calls and the revenue at stake. When an issue moves to Done, the app drafts a follow-up for each account that asked. The drafts are Jira comments for review, and nothing is ever sent to a customer.

Around that core there is a pre-call brief, a topic search, a weekly digest ranked by revenue, a secured web trigger for call-completed events, a Teamwork Graph connector that only receives derived summaries, and a `rovo:mcp` module with three read-only tools.

## How it is built

| Capability | Forge module |
|---|---|
| Agent | `rovo:agent` (`call-context-agent`) with ten `rovo:action` modules |
| Other agents | `rovo:mcp` (find-similar-issues, get-customer-evidence, prepare-call-brief) |
| Evidence on issues | `jira:issuePanel` (UI Kit), data in a Jira issue property |
| Follow-up drafts | `trigger` on `avi:jira:updated:issue`, with `@forge/llm` |
| Weekly digest | `scheduledTrigger` |
| Push ingestion | `webtrigger` and a consumer on a Forge Queue |
| Teamwork Graph | `graph:connector` |

Chat actions run as the signed-in user. Only the background pipeline and the triggers run as the app. The code is in `src/`, the manifest is `manifest.yml`, and the diagrams are in `docs/`.

## Run the tests

```
npm install
npm test
```

The tests use a fake Jira and Confluence, so they need no site or credentials (66 tests).

## Deploy your own copy

```
npm install -g @forge/cli
forge login
forge register        # gives the app your own app ID
forge deploy
forge install
```

Settings are Forge variables. All of them are optional for the demo, which uses ten bundled synthetic calls:

- `WEBHOOK_SECRET` turns on the call-completed web trigger (requests without the `x-call-context-secret` header get 401).
- `GONG_ACCESS_KEY`, `GONG_ACCESS_SECRET` and `GONG_BASE_URL` switch from the bundled calls to live Gong. Set the Gong ones with `forge variables set --encrypt`.

## What is not confirmed

- Live Gong with real credentials is untested. Gong's webhook rules cannot send the custom secret header, so a direct Gong feed would need a small relay.
- Atlassian's external MCP access is a Preview feature. I called the three tools once, from Claude Code, on one site.
- Teamwork Graph documents are indexed, but I have not confirmed they appear in Rovo search.
- The unattended weekly digest run has not been observed.

All demo data is synthetic. The full write-up is in `docs/`: [PDF](docs/Call_Context_Codegeist_2026_Submission.pdf) and [Word](docs/Call_Context_Codegeist_2026_Submission.docx), with the architecture diagram ([PNG](docs/architecture.png), [SVG](docs/architecture.svg)).
