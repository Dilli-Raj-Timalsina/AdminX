# Security policy

## Supported versions

AdminX is in early development. Security fixes land on `main` and ship as a patch release for the latest minor version (see [Releases](https://github.com/Dilli-Raj-Timalsina/AdminX/releases)). Older versions don't receive fixes.

## Reporting a vulnerability

Please don't report security problems in public issues, pull requests or discussions.

Report them privately through GitHub instead: open the repository's **Security** tab and choose **Report a vulnerability**, or use [this link](https://github.com/Dilli-Raj-Timalsina/AdminX/security/advisories/new). Please include:

- what an attacker could do, and which part is affected (the generated API, the admin panel, the MCP endpoint, the CLI)
- steps or a proof of concept to reproduce it
- the `adminxjs` version or commit you tested

We aim to acknowledge reports within 7 days. Once a report is confirmed, we'll work on a fix with you, agree on when to disclose it, and credit you in the advisory unless you'd rather stay anonymous.

## Scope

AdminX generates database tables, an API and an admin panel from entity definitions. Problems in what it generates and serves are in scope, for example SQL injection, validation bypasses, cross-site scripting in the admin panel, MCP tools that do more than their description says, or unsafe defaults.

AdminX has no authentication yet ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)), so the API, the admin panel and the MCP endpoint are meant for trusted networks, or for mounting behind your own authentication middleware. That anyone who can reach them can change data is a known limitation, not a vulnerability, until authentication ships.
