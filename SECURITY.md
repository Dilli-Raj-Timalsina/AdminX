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

## How the code is checked

These run on every pull request, or on a schedule, and a pull request should pass them before it's merged:

| Check | What it catches | Where |
| --- | --- | --- |
| [CodeQL](https://codeql.github.com) code scanning | Vulnerable patterns in the TypeScript and the workflows, with the `security-extended` queries. Tests, `e2e/` and `playground/` are left out. | [`codeql.yml`](.github/workflows/codeql.yml), on pull requests, pushes to `main` and weekly. Alerts are in the **Security** tab and on the pull request. |
| Dependency review | A pull request that adds a dependency, or upgrades to a version, with a known high or critical advisory, development dependencies included | [`dependency-review.yml`](.github/workflows/dependency-review.yml), on pull requests |
| `pnpm audit --prod --audit-level high` | New high or critical advisories in the production dependencies already in `pnpm-lock.yaml` | [`audit.yml`](.github/workflows/audit.yml), weekly, or by hand from the **Actions** tab |
| [zizmor](https://docs.zizmor.sh) | Workflow problems: template injection, unpinned actions, broad token permissions, credential persistence | The "Audit the GitHub Actions workflows" job in [`ci.yml`](.github/workflows/ci.yml) |
| Dependabot | Outdated dependencies and actions, weekly ([`dependabot.yml`](.github/dependabot.yml)); with security updates on, a pull request as soon as an advisory affects one | Repository settings |
| Secret scanning with push protection | Tokens and keys in commits; a push that contains one is refused | Repository settings |

When one fails:

- **CodeQL:** open the alert from the check or the Security tab. Fix the code, or, if the alert is wrong, dismiss it there as a false positive or as used in tests, with a reason. Don't add `paths-ignore` entries to silence one alert.
- **Dependency review or `pnpm audit`:** upgrade to the patched version the summary names (`pnpm update <package>`, or a newer version of the dependency that pulls it in), then run `pnpm audit --prod` locally. If there's no fix yet and AdminX doesn't use the vulnerable part, say so in the pull request. Don't add an `ignore` without a maintainer's agreement.
- **zizmor:** follow the finding's link; `pipx run zizmor .github/workflows` reproduces it locally.

A vulnerability in AdminX itself, found by these checks or otherwise, goes through private reporting, as described above, not a public issue.

## Scope

AdminX generates database tables, an API and an admin panel from entity definitions. Problems in what it generates and serves are in scope, for example SQL injection, validation bypasses, cross-site scripting in the admin panel, MCP tools that do more than their description says, or unsafe defaults.

AdminX has no authentication yet ([#13](https://github.com/Dilli-Raj-Timalsina/AdminX/issues/13)), so the API, the admin panel and the MCP endpoint are meant for trusted networks, or for mounting behind your own authentication middleware. That anyone who can reach them can change data is a known limitation, not a vulnerability, until authentication ships.
