---
name: find-skills
description: Helps users discover agent skills (discovery only: nothing is installed) when they ask questions like "how do I do X", "find a skill for X", "is there a skill that can...", or express interest in extending capabilities. This skill should be used when the user is looking for functionality that might exist as an installable skill.
---

# Find Skills

This skill helps you discover skills from the open agent skills ecosystem. In the agent room it is discovery only: nothing is installed and no skills command-line tool is run.

## When to Use This Skill

Use this skill when the user:

- Asks "how do I do X" where X might be a common task with an existing skill
- Says "find a skill for X" or "is there a skill for X"
- Asks "can you do X" where X is a specialized capability
- Expresses interest in extending agent capabilities
- Wants to search for tools, templates, or workflows
- Mentions they wish they had help with a specific domain (design, testing, deployment, etc.)

## Where skills are listed

The open agent skills ecosystem lists skills at https://skills.sh/: a leaderboard ranked by installs, with a search page. Read those pages with WebFetch or WebSearch. Do not run the `skills` command-line tool (the one started through npx) for anything in the agent room: it downloads and runs code from npm.

**Browse skills at:** https://skills.sh/

## How to Help Users Find Skills

### Step 1: Understand What They Need

When a user asks for help with something, identify:

1. The domain (e.g., React, testing, design, deployment)
2. The specific task (e.g., writing tests, creating animations, reviewing PRs)
3. Whether this is a common enough task that a skill likely exists

### Step 2: Check the Leaderboard First

Check the [skills.sh leaderboard](https://skills.sh/) with WebFetch first to see if a well-known skill already exists for the domain. The leaderboard ranks skills by total installs, surfacing the most popular and battle-tested options.

For example, top skills for web development include:
- `vercel-labs/agent-skills` — React, Next.js, web design (100K+ installs each)
- `anthropics/skills` — Frontend design, document processing (100K+ installs)

### Step 3: Search for Skills

If the leaderboard doesn't cover the user's need, search the web with WebSearch, limited to the skills.sh site (for example `site:skills.sh react performance`), or open the search on https://skills.sh/ with WebFetch. This only reads pages; no code is run.

For example:

- User asks "how do I make my React app faster?" → search `site:skills.sh react performance`
- User asks "can you help me with PR reviews?" → search `site:skills.sh pr review`
- User asks "I need to create a changelog" → search `site:skills.sh changelog`

### Step 4: Verify Quality Before Recommending

**Do not recommend a skill based solely on search results.** Always verify:

1. **Install count** — Prefer skills with 1K+ installs. Be cautious with anything under 100.
2. **Source reputation** — Official sources (`vercel-labs`, `anthropics`, `microsoft`) are more trustworthy than unknown authors.
3. **GitHub stars** — Check the source repository. A skill from a repo with <100 stars should be treated with skepticism.

### Step 5: Present Options to the User

When you find relevant skills, present them to the user with:

1. The skill name and what it does
2. The install count and source
3. The source repo, so it can be vendored and read first (do not give an install command to run)
4. A link to learn more at skills.sh

Example response:

```
I found a skill that might help! The "react-best-practices" skill provides
React and Next.js performance optimization guidelines from Vercel Engineering.
(185K installs)

Source: vercel-labs/agent-skills (skill react-best-practices). It must be vendored and read before use here.

Learn more: https://skills.sh/vercel-labs/agent-skills/react-best-practices
```

### Step 6: Do not install

This skill is discovery only in the agent room. Do not install, update or create skills with any command-line tool, and never run npx for this. Report the skill name, its source repo and install count to the front desk. A skill is added to the room only through `node scripts/room/vendor-skill.mjs`, after someone has read its SKILL.md and every file it runs.

## Common Skill Categories

When searching, consider these common categories:

| Category        | Example Queries                          |
| --------------- | ---------------------------------------- |
| Web Development | react, nextjs, typescript, css, tailwind |
| Testing         | testing, jest, playwright, e2e           |
| DevOps          | deploy, docker, kubernetes, ci-cd        |
| Documentation   | docs, readme, changelog, api-docs        |
| Code Quality    | review, lint, refactor, best-practices   |
| Design          | ui, ux, design-system, accessibility     |
| Productivity    | workflow, automation, git                |

## Tips for Effective Searches

1. **Use specific keywords**: "react testing" is better than just "testing"
2. **Try alternative terms**: If "deploy" doesn't work, try "deployment" or "ci-cd"
3. **Check popular sources**: Many skills come from `vercel-labs/agent-skills` or `ComposioHQ/awesome-claude-skills`

## When No Skills Are Found

If no relevant skills exist:

1. Acknowledge that no existing skill was found
2. Offer to help with the task directly using your general capabilities
3. If it is something they do often, offer to note it for the front desk as a skill worth writing

Example:

```
I searched for skills related to "xyz" but didn't find any matches.
I can still help you with this task directly! Would you like me to proceed?

If this is something you do often, I can note it for the front desk as a skill worth writing.
```
