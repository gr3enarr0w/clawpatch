---
title: Validation and Revalidation
description: "Validation commands during fix workflow and revalidation process"
---

# Validation and Revalidation

Validation happens during `clawpatch fix`.

Configured commands run in order:

- configured format command
- feature-specific test commands
- configured typecheck command
- configured lint command
- configured test command

Duplicate commands run once. A mapper may suppress the configured test fallback
for a feature when it identifies an unsuitable task, such as a persistent Turbo
task. Validation commands have a ten-minute default timeout, configurable through
`CLAWPATCH_VALIDATION_TIMEOUT_MS`.

Commands are detected during `clawpatch init` or configured in
`.clawpatch/config.json`.

Example:

```json
{
  "commands": {
    "format": "pnpm format",
    "lint": "pnpm lint",
    "typecheck": "pnpm typecheck",
    "test": "pnpm test"
  }
}
```

`clawpatch revalidate --finding <id>` runs a separate provider pass and updates
the finding status based on that result. `clawpatch revalidate --all` rechecks a
filtered queue and records one history entry per finding.

Current limitations:

- no `--skip-*` validation flags
- no targeted test command generation per finding
- no parallel batch revalidation

## Report-only workflow integration

Use the `clawpatch/workflow-report` package entry from a trusted workflow
host. It is separate from `clawpatch fix`, SARIF import, provider calls, and
repository or repair-queue state. It is not a standalone shell command.

The host must authorize the exact run and approved immutable Git snapshot,
resolve the pinned scanner policy, and provide a durable operation ledger.
The ledger must reject changed scope for the same operation and recover a
previous receipt rather than replay an ambiguous scanner dispatch. No caller
checkout, command, or linter configuration is accepted by this interface.
On a local POSIX host, `clawpatch/workflow-report-ledger` supplies the
owner-private disk ledger. An unresolved claim requires reconciliation;
it is never retried automatically.
Missing detector coverage is incomplete, not clean.

The optional `clawpatch/workflow-report-gateway` adapter provides handlers for
`clawpatch.workflowReport.start` and `clawpatch.workflowReport.get`. The
OpenClaw host must register these with the appropriate operator scope and bind
them to the authenticated requester and native approval. Importing the adapter
does not register a method or grant permissions.
