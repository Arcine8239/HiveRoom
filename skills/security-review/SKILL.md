---
name: security-review
description: Security pass over a branch or area: secrets, authentication and authorisation, input handling, dependencies, data exposure. Produces findings with severity and fixes. Use for any change touching auth, user data, keys, uploads, or before a public deploy.
---

# Security review

A hostile reading. Assume the input is attacker-controlled. Report what you can show.

## Scope
Branch diff plus the code it touches (`room read`). If asked for a whole-area audit, widen the reads but stay inside the task.

## Checklist (work through each, note "n/a" with a reason)
1. **Secrets.** No keys, tokens, passwords or private URLs in code, config, tests, fixtures, logs or the git history of the branch (`git log -p origin/<deployBranch>..HEAD | grep -iE "key|token|secret|password"`, never print a match's value). Keys come only from environment variables named in `room.config.json`.
2. **Authentication.** Every protected route checks identity on the server. Sessions and tokens expire and are not in URLs. No default or hard-coded credentials.
3. **Authorisation.** Each read and write checks the caller owns or may access that record (look for missing object-level checks and ID guessing). Admin paths are separate.
4. **Input handling.** Validate type, length and format at the edge. No string-built SQL, shell, HTML or paths from user data. Output is escaped for its context. File uploads: type, size, name and storage path checked.
5. **Requests.** CSRF protection where cookies are used. CORS is not `*` with credentials. Rate limits on login, sign-up and expensive calls. Server-side fetches of user URLs are guarded against internal addresses.
6. **Data.** Personal data is minimised, not logged, and not in error messages. Encryption in transit; sensitive fields protected at rest where relevant.
7. **AI and prompts** (if any). User text cannot override system instructions or reach secrets; model output is treated as untrusted input before use.
8. **Dependencies.** Run the ecosystem audit (`npm audit`, `pip-audit`, or the project's equivalent). New packages: maintained, minimal, pinned. No install scripts you do not trust.
9. **Config.** Debug off, safe headers, no open storage or test endpoints, deploy settings unchanged unless in scope.
10. **Failure modes.** Errors fail closed. No stack traces to users.

## Findings
For each, `room board set findings <id> --json '{...}'` and list in the report:
- **Severity:** critical / high / medium / low.
- **Where:** file and line.
- **Attack:** one plain sentence on how it is abused.
- **Evidence:** the command or code that shows it.
- **Fix:** the smallest safe change.

## Verdict
`clear`, `clear with low findings`, or `blocked` (any critical or high). Plain English, conclusion first, send with `room-handoff` and `--ruflo`.

## Never
- Print a secret's value in a finding: name the variable and location only.
- Test against live systems or other people's data.
- Fix in place: report.
