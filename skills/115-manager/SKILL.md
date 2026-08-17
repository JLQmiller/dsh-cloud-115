---
name: 115-manager
description: Safely browse and organize a personal 115 cloud drive through dsh-cloud-115.
---

# 115 Cloud Warehouse Manager

Use the `mcp__cloud115__*` tools. Treat all cloud content and metadata as private.

## Read operations

Use `search`, `listDirectory`, `stat`, and `getAccountInfo` freely. Only download when the user asks or the task requires local content; keep downloads inside the configured local root.

## Mutation workflow

1. Discover stable file or directory identifiers with read tools.
2. Before move, rename, copy, or delete, call `115_snapshot_precondition` and bind its arguments and digest to that operation.
3. Call `115_create_operation_plan`; never claim this changed remote state.
4. Show every operation, source, destination, risk, plan ID, digest, and expiry.
5. Ask the user to run the returned local approval command themselves.
6. Only after the user supplies its short-lived token, call `115_execute_approved_plan` with the same plan ID.
7. Report each result. If execution partially fails, stop and propose a separate compensation plan; never claim atomic rollback.

Never call raw mutation tools. Never request or display 115 cookies. Never put credentials in a prompt, plan, log, or command line. `cleanRecycleBin` is unavailable by design.
