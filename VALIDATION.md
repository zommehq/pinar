# Validation

A change is done only when the checks below have actually run on the final tree and their output is recorded with the work. A green check on a different revision is not proof.

## What must be proven

- **Behavior:** the change does what the task describes, exercised through the project's real entry points — unit tests, API contracts, and E2E where a browser surface is involved.
- **Contracts:** request and response shapes, persistence and ownership rules, and message keys stay consistent for every consumer, including other configurations.
- **Input handling:** hostile and malformed inputs are rejected without leaking values or causing unintended writes; where order matters, reads, writes and observable effects are asserted separately.
- **UI:** production UI follows `DESIGN.md`; the real render is reviewed in light and dark at the narrow panel width and both design gates pass.
- **Build:** the affected targets compile and the changed artifacts are produced by the project's own commands.

## Gates

Run each with the project's own configuration and record the command, exit status and the location of the full log:

```sh
bun run typecheck
env -u NODE_USE_ENV_PROXY bun run test
bun scripts/design/check-classes.ts --project .
bun scripts/design/check-tokens.ts --project .
bunx @google/design.md@0.4.0 lint DESIGN.md
bun run build:local
bun run build:ext
```

Browser-facing changes additionally run the focused Playwright specs on Chromium with the pinned browser path and a dedicated port:

```sh
PLAYWRIGHT_BROWSERS_PATH=$HOME/Library/Caches/pinar-playwright PINAR_E2E_PORT=17395 \
  bunx playwright test --project=chromium --workers 1 <specs>
```

## Evidence

Record exact commands, exit codes, counts and the tree they ran on; distinguish checks run in the shared checkout from checks run in an isolated copy. A test that reads only surface markup does not prove behavior. If a check cannot run in this environment, name it, give the reason and state what the host must run.
