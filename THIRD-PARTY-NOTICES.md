# Third-party notices

The room vendors the skills below so it works without a network. Each skill's folder keeps its own `LICENSE` and `SOURCE.md`
(upstream repo, path, licence, and any local changes). The licence of a skill folder is the licence listed here, not the room's own.

| Skill folder | Upstream | Licence |
|---|---|---|
| `skills/accessibility-engineering` | https://github.com/addyosmani/agent-skills | MIT |
| `skills/anti-sycophancy` | https://github.com/mskadu/opencode-agent-skills | MIT |
| `skills/api-design-principles` | https://github.com/wshobson/agents | MIT |
| `skills/architecture-patterns` | https://github.com/wshobson/agents | MIT |
| `skills/auth-implementation-patterns` | https://github.com/wshobson/agents | MIT |
| `skills/brainstorming` | https://github.com/obra/superpowers | MIT |
| `skills/caveman` | https://github.com/JuliusBrussee/caveman | Apache-2.0 |
| `skills/claude-council` | https://github.com/amgadelgamal/claude-council | MIT |
| `skills/cloudflare-security-audit` | https://github.com/cloudflare/security-audit-skill | MIT |
| `skills/code-review-excellence` | https://github.com/wshobson/agents | MIT |
| `skills/database-migration` | https://github.com/wshobson/agents | MIT |
| `skills/diagram-design` | https://github.com/cathrynlavery/diagram-design | MIT |
| `skills/dispatching-parallel-agents` | https://github.com/obra/superpowers | MIT |
| `skills/e2e-testing-patterns` | https://github.com/wshobson/agents | MIT |
| `skills/embedding-strategies` | https://github.com/wshobson/agents | MIT |
| `skills/error-handling-patterns` | https://github.com/wshobson/agents | MIT |
| `skills/executing-plans` | https://github.com/obra/superpowers | MIT |
| `skills/find-skills` | https://github.com/vercel-labs/skills | MIT |
| `skills/frontend-design` | https://github.com/anthropics/skills | Apache-2.0 |
| `skills/frontend-ui-engineering` | https://github.com/addyosmani/agent-skills | MIT |
| `skills/hooks-automation` | https://github.com/ruvnet/ruflo | MIT |
| `skills/hybrid-search-implementation` | https://github.com/wshobson/agents | MIT |
| `skills/impeccable` | https://github.com/pbakaus/impeccable | Apache-2.0 |
| `skills/llm-evaluation` | https://github.com/wshobson/agents | MIT |
| `skills/mcp-builder` | https://github.com/anthropics/skills | Apache-2.0 |
| `skills/nextjs-app-router-patterns` | https://github.com/wshobson/agents | MIT |
| `skills/pair-programming` | https://github.com/ruvnet/ruflo | MIT |
| `skills/prompt-engineering-patterns` | https://github.com/wshobson/agents | MIT |
| `skills/rag-implementation` | https://github.com/wshobson/agents | MIT |
| `skills/react-state-management` | https://github.com/wshobson/agents | MIT |
| `skills/receiving-code-review` | https://github.com/obra/superpowers | MIT |
| `skills/requesting-code-review` | https://github.com/obra/superpowers | MIT |
| `skills/skill-builder` | https://github.com/ruvnet/ruflo | MIT |
| `skills/source-driven-development` | https://github.com/addyosmani/agent-skills | MIT |
| `skills/sparc-methodology` | https://github.com/ruvnet/ruflo | MIT |
| `skills/sql-optimization-patterns` | https://github.com/wshobson/agents | MIT |
| `skills/stream-chain` | https://github.com/ruvnet/ruflo | MIT |
| `skills/subagent-driven-development` | https://github.com/obra/superpowers | MIT |
| `skills/supabase-postgres-best-practices` | https://github.com/supabase/agent-skills | MIT |
| `skills/swarm-advanced` | https://github.com/ruvnet/ruflo | MIT |
| `skills/swarm-orchestration` | https://github.com/ruvnet/ruflo | MIT |
| `skills/systematic-debugging` | https://github.com/obra/superpowers | MIT |
| `skills/task-observer` | https://github.com/rebelytics/one-skill-to-rule-them-all | CC-BY-4.0 |
| `skills/test-driven-development` | https://github.com/obra/superpowers | MIT |
| `skills/trailofbits-agentic-actions-auditor` | https://github.com/trailofbits/skills | CC-BY-SA-4.0 |
| `skills/trailofbits-differential-review` | https://github.com/trailofbits/skills | CC-BY-SA-4.0 |
| `skills/trailofbits-fp-check` | https://github.com/trailofbits/skills | CC-BY-SA-4.0 |
| `skills/trailofbits-property-based-testing` | https://github.com/trailofbits/skills | CC-BY-SA-4.0 |
| `skills/trailofbits-sharp-edges` | https://github.com/trailofbits/skills | CC-BY-SA-4.0 |
| `skills/trailofbits-variant-analysis` | https://github.com/trailofbits/skills | CC-BY-SA-4.0 |
| `skills/trailofbits-vulnerability-triage-brocards` | https://github.com/trailofbits/skills | CC-BY-SA-4.0 |
| `skills/ui-ux-pro-max` | https://github.com/nextlevelbuilder/ui-ux-pro-max-skill | MIT |
| `skills/using-git-worktrees` | https://github.com/obra/superpowers | MIT |
| `skills/verification-before-completion` | https://github.com/obra/superpowers | MIT |
| `skills/verification-quality` | https://github.com/ruvnet/ruflo | MIT |
| `skills/wcag-audit-patterns` | https://github.com/wshobson/agents | MIT |
| `skills/web-research` | https://github.com/langchain-ai/deepagents | MIT |
| `skills/webapp-testing` | https://github.com/anthropics/skills | Apache-2.0 |
| `skills/writing-plans` | https://github.com/obra/superpowers | MIT |

**Share-alike notice.** The `trailofbits-*` folders are CC BY-SA 4.0. Anything adapted from them must stay under CC BY-SA 4.0 with
attribution to Trail of Bits. They are kept in their own folders so the rest of the room's licence is unaffected. If that does not suit
your project, delete those folders and the `trailofbits-*` entries in seat files (`.room/seats/verification.json`, `prod-backend.json`).

**Programs the room installs, not copies.** Ruflo (npm `ruflo`, MIT, ruvnet) and Graphify (PyPI `graphifyy`) are installed at pinned versions by
`scripts/room/setup.sh`. Optional command-line tools in `.room/clis.json` are installed on demand from their own sources.

The room's own files (scripts, seats, rules, the original skills such as `room-*`, `brainstorm`, `plan`, `tool-setup`) are under the root `LICENSE`.
