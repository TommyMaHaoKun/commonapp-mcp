# Common App MCP

[中文安装与使用教程](TUTORIAL.zh-CN.md)

An MCP server for the Common App **first-year applicant** portal. Use a local Chrome session to edit draft essays and choices, check saved answers, find college-specific questions, and compare your current application with submitted PDF text. This is an independent project, unaffiliated with Common App.

## Quick start on Windows

You need Google Chrome, Node.js 24 with npm, and the Codex CLI. Run `node --version`, `npm --version`, and `codex --version` in a terminal to check your setup.

1. Choose **Code → Download ZIP** on GitHub. Extract it to a permanent folder. You can also clone the repository.
2. In PowerShell, open the folder containing `package.json` and run `.\install.cmd`. The script installs dependencies, builds the server, registers `commonapp` with Codex, and opens a dedicated Chrome window.
3. Sign in **in that window**. Wait for the dashboard to load and the window to close. Keep credentials and verification codes out of chat.
4. Run `codex mcp get commonapp` to check registration. Open a new Codex conversation and try this request.

> Use Common App MCP to list the titles and completion statuses of my application sections. Omit my personal details and answers.

To update from a new checkout, run the installer in the new folder. For a manual installation, run these commands in PowerShell from the repository root.

```powershell
npm.cmd ci --include=dev
npm.cmd run build
codex mcp add commonapp -- (Get-Command node.exe).Source (Resolve-Path .\dist\index.js).Path
.\login.cmd
```

Other local MCP clients can launch `node` with the absolute path to `dist/index.js` as the only argument, using stdio. Run `login.cmd` first.

## Workflows

- **Review one form.** Ask for the activity descriptions and time commitments grouped by entry. Start with `commonapp_dashboard` and follow returned paths with `commonapp_fetch`. Choose `fields` for answers, `links` for subpages, or `text` for instructions and deadlines.
- **Review a college.** Use its dashboard `college_id` to limit a scan. Read the recommender and FERPA page for visible statuses. For a locked form, use `commonapp_pdf` to read what was submitted.
- **Search across the account.** Call `commonapp_fetch_all` once, then poll `commonapp_status` every 10 seconds until the scan ends. Inspect failures before interpreting missing results. Search the cached pages, or read them in chunks.

### Edit a draft

> Find my essay question and show me a preview with the new text I provide. Wait for my approval before saving.

1. Use `commonapp_fetch` to get the full question page path. Call `commonapp_draft_fields` with that path. To list a dropdown's available options, call it again with the same path and the field's `field_id`.
2. Call `commonapp_write_draft` with that path, `field_id`, the current `value` copied into `expected`, and your new `value`. The default is a preview. For essays, use plain text with line breaks. Replacing an essay replaces its styling. For a single choice use its exact label. For checkboxes supply the complete set of labels to keep, such as `["Arts","Music"]`.
3. Review the change. To save, repeat the call with `"confirm":true`. The tool checks the old answer, uses the form's Continue button and reads the question in a new tab. `verified` means the answer matched after reopening. `unchanged` means the answer already matched. If verification fails, read the live field before deciding whether to try again.

Each save handles one visible question. Changing a choice can affect related questions. Review the section afterward. A save attempt clears the scan cache. Only supported, uniquely identified fields are listed.

### Tool reference

Arguments below are JSON. Replace illustrative IDs and paths with values returned by your own dashboard.

| Tool | Example arguments | Result |
| --- | --- | --- |
| `commonapp_login` | `{}` | Opens Chrome for manual sign-in |
| `commonapp_dashboard` | `{}` | Sections, college IDs and progress |
| `commonapp_fetch` | `{"path":"/mycolleges/900001/about","view":"links"}` | A live or cached page |
| `commonapp_draft_fields` | `{"path":"/common/7/9001"}` | Live field IDs, questions and current answers |
| `commonapp_write_draft` | `{"path":"/common/7/9001","field_id":"0123456789abcdef01234567","expected":"","value":"New text"}` | Preview a change to one answer |
| `commonapp_fetch_all` | `{"scope":"all","include_pdfs":true}` | Starts a background scan |
| `commonapp_status` | `{}` | Scan state, totals and first errors |
| `commonapp_list` | `{"failed":true}` | Failed paths, or cached pages when omitted |
| `commonapp_search` | `{"query":"robotics","source":"fields"}` | Literal matches in cached data |
| `commonapp_pdf` | `{"college_id":900001,"kind":"writing","page":1}` | One submitted PDF page as text |
| `commonapp_read_all` | `{"offset":0}` | JSON fragment from the cache |
| `commonapp_stop` | `{"clear":true}` | Stops after the current batch and clears cached records |

Scan scopes are `index`, `common`, `colleges`, `documents`, and `all`. Use `college_id` with a college scope for a single school. A new scan replaces the previous cache. A scan can finish with `done`, `partial`, `failed`, or `cancelled`. Use `refresh: true` for a fresh single-page read after the scan.

Pass each non-null `next_offset` back as `offset`. Append `items` for list results. Concatenate `fragment` values before parsing JSON. PDF pages are numbered from 1. Use `kind: "application"` for the main submission.

## Privacy and limits

- Only use an account you are authorized to access. The reader uses the applicant website and blocks write requests during reads. A confirmed edit permits one matching draft answer request. There are no tools to invite recommenders, pay fees or submit applications.
- The dedicated Chrome profile under `%LOCALAPPDATA%\CommonAppMCP\Chrome` retains session data. Extracted records live in server memory. Tool results can enter your MCP client's conversation history and may be sent to its model provider. Use a trusted client and request only the data you need.
- The scan follows supported applicant pages. It excludes private recommendation letters, hidden conditional questions, payment receipts, original uploaded attachments and third-party portals. Image-only PDF pages have no searchable text. Portal changes can affect coverage.
- Keep browser profiles, personal files, URLs with access tokens, logs, screenshots and tool outputs out of public issues and commits.

## Troubleshooting and removal

If sign-in expires, call `commonapp_login`. For a busy profile, finish the current scan or close the dedicated login window. If a tool is missing, check `codex mcp get commonapp`, confirm the configured file exists, then start a new session.

Run `codex mcp remove commonapp` to unregister the server. To erase the saved login, close the server and its Chrome windows before deleting the dedicated profile folder above.

## Development

Run `npm ci` and `npm test`. The default suite runs locally with synthetic forms and requires Chrome. It checks path restrictions, scan scopes, field extraction, draft previews, save and readback checks, PDF text and the MCP handshake.

`node test/live.mjs` and `node test/audit.mjs` are opt-in checks that use the signed-in account. The audit scans the full account. Keep their output private.
