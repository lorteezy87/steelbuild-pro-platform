# MCP endpoint

`POST /api/mcp` on a company's own address (for example `https://fmsteel.steelbuild-pro.com/api/mcp`) lets an
AI assistant such as Highlight or Claude read that company's workspace through the Model Context Protocol.

- **Read-only.** It offers the in-app assistant's lookups (jobs, schedule, look-ahead, logs, daily reports,
  deliveries, drawings, documents, crew workload). Memory actions and the money lookups (job financials,
  schedule of values, pay applications, expenses) are not offered; see `MCP_EXCLUDED` in `server/api/mcp.ts`.
- **No money.** Dollar figures, pay and bill rates, change-order and backcharge totals and cost indicators
  are removed from every result by field name (`server/api/mcpRedact.ts`). Free text (log descriptions,
  notes, document text) is passed through as written.
- **Sign-in.** A personal API token, the same kind `/api/v2` uses: `Authorization: Bearer ks_…`. Create one
  on the Account page ("Manage my API tokens" on the API page). The caller sees what the token's owner can
  open, and nothing more.
- **Limits.** Shared with the REST API: 600 calls per hour per token, and an address is blocked for the hour
  after 30 wrong tokens.
- **Transport.** Streamable HTTP answered as JSON, with no session and no event stream (GET is 405), so any
  app process can answer any call.

## Connecting a client

Clients that accept a URL and a header (Highlight's custom connection works this way): use the URL above and
add the header `Authorization` with the value `Bearer <token>`.

Clients that only run a command (needs Node.js; on Windows PowerShell use `npx.cmd`):

```
npx -y mcp-remote https://<company>.steelbuild-pro.com/api/mcp --header "Authorization: Bearer <token>"
```
