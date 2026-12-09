import fs from 'node:fs'
import path from 'node:path'

export const AGENT_SKILL_NAME = 'xworkspace'

/** Teaches an agent how to read and change the user's projects, tasks and resources. */
export const AGENT_SKILL_MARKDOWN = `---
name: xworkspace
description: Read and update the user's personal Xingular Workspace projects, milestones, tasks, resources and markdown notes. Use when asked about their tasks, deadlines, projects, saved links or notes, or to add or change them.
---

# Xingular Workspace

The workspace is the user's personal projects, milestones, status updates, tasks and resources. It is
separate from any code repository. Prefer the MCP tools (\`x_workspace_*\`) when they are connected;
they ask the user to approve every change. Otherwise use the \`xworkspace\` CLI.

## CLI

Every command prints one JSON object: \`{ ok, command, exitCode, data | error }\`.
Exit codes: 0 ok, 2 unknown command, 3 invalid input or not found, 4 store busy or I/O, 5 conflict.

Read:

    xworkspace status
    xworkspace context --limit 20              # active projects and open tasks, bounded
    xworkspace search "roadmap"
    xworkspace project list | project get <id>
    xworkspace task list --open --project <id> | task get <id>
    xworkspace milestone list --project <id> | update list --project <id>
    xworkspace resource list --project <id> | view list
    xworkspace changes --actor mcp             # what agents changed recently
    xworkspace folder list | note list --folder <id|name> --tag <tag>
    xworkspace note read <folder>:<path.md>    # content and revision

Change (applies immediately; add \`--dry-run\` to see the effect first):

    xworkspace project create --name "Launch" --tags work,q1
    xworkspace milestone create --project <id> --title "Beta" --end-date 2026-06-01
    xworkspace task create --title "Write docs" --project <id> --milestone <id> --date 2026-05-20 --priority high
    xworkspace task edit <id> --status in-progress --estimate-minutes 90
    xworkspace task done <id> | task reopen <id> | task delete <id>
    xworkspace task repeat <id> --rrule FREQ=WEEKLY --horizon 6   # --off to stop
    xworkspace update create --project <id> --status on-track --markdown "Shipped the beta."
    xworkspace resource create --canonical-uri https://example.com/spec --title Spec --projects <id>
    xworkspace project archive <id> | project delete <id> --tasks unassign
    xworkspace note create <folder>:Ideas/Plan --content "# Plan"
    xworkspace note write <folder>:Ideas/Plan.md --stdin --revision <rev>
    xworkspace note move <folder>:Ideas/Plan.md Archive/Plan.md | note delete <folder>:Old.md

Rules of thumb:

- Dates are \`YYYY-MM-DD\`, times \`HH:mm\`. Use the value \`null\` to clear a field (\`--date null\`).
- Lists are comma separated (\`--tags a,b\`). For anything else pass JSON: \`--input '{...}'\` or \`--input -\`.
- Statuses: pending, backlog, in-progress, blocked, canceled, completed. Priorities: low, medium, high.
- Deleting a project requires \`--tasks delete\` or \`--tasks unassign\`. Deletions cannot be undone; confirm first.
- Notes are plain markdown files; tags live in front matter (\`tags: [a, b]\`), links are \`[[Note]]\`.
  Read a note first and pass its revision when writing so newer edits are not overwritten.
- Do not invent ids. Run a list or search command and copy the \`id\` from the result.
- Unknown flags are rejected, so a typo fails loudly instead of being ignored.

## MCP approval flow

\`x_workspace_mutation_preview\` validates a change and returns an \`approvalToken\` and a summary.
It does not change anything. Show the summary to the user, and only after they approve call
\`x_workspace_mutation_apply\` with the token. Tokens are single use and expire after five minutes.
`

export interface SkillInstallResult {
  destination: string
}

/** Writes <destination>/xworkspace/SKILL.md, replacing an earlier copy of this skill. */
export function installAgentSkill(destination: string): SkillInstallResult {
  const directory = path.join(path.resolve(destination), AGENT_SKILL_NAME)
  fs.mkdirSync(directory, { recursive: true })
  fs.writeFileSync(path.join(directory, 'SKILL.md'), AGENT_SKILL_MARKDOWN)
  return { destination: directory }
}
