# Xingular Workspace Documentation

Use this index to find the current product description, user guidance, and implementation references. Source code and tests remain authoritative when behavior changes.

## Product

- [Overview](overview.md) — product purpose, values, and five feature pillars.
- [App features](app-features.md) — current surfaces, behavior, and availability notes.
- [User guide](xingularity-user-guidance.md) — setup and user workflows.

## Implementation

- Current implementation: [Pages and data models](app-pages-and-data.md) — process boundaries, storage ownership, domain models, and page responsibilities.
- [Repository context](repository-context.md) — fast repository orientation and source-of-truth map.
- [Workspace copy migration](reference/workspace-copy-migration.md) — separate-vault conversion, preflight, recovery, and validation boundaries.
- [Design notes](design-notes.md) — implementation rationale for indexing and related foundations.
- [Vault revamp](revamp/README.md) — current-state audits and proposed vault architecture.
- [Feature backlog and implementation records](more-feature-backlog/README.md) — backlog status and implementation evidence.

## Interfaces and operations

- [Xingularity CLI](xingularity-cli.md) — portable vault command interface.
- [X-Workspace CLI](x-workspace-cli.md) — bound workspace context and mutation interface.
- [X-Workspace MCP](x-workspace-mcp.md) — MCP setup and contract.
- [Performance review](performance-review.md) and [audit log](performance-audit-log.md) — performance policy and measured runs.
- [Design system](design-system/overview.md) — shared renderer primitives and tokens.
- [Workspace Assistant](features/workspace-assistant.md) — attached context, restricted Harness execution, draft review, and local history.

## Documentation conventions

- Living product and implementation docs describe behavior verified in the current source and tests.
- The feature backlog index owns backlog IDs and their implementation-record links; this index does not duplicate those statuses.
- Treat proposals and experiments as historical or planned evidence, not proof that a capability is available in the app.
