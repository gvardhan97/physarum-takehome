# Repository guide

This TypeScript project demonstrates in-memory task dependencies and metrics.
`E1-task-dependencies/` and `E4-metrics/` each contain `src/` and `tests/`.
Root configuration defines the shared commands and `.github/workflows/` holds CI.

- Inspect the existing code and tests before changing them. Keep changes scoped to the request.
- Install with `npm ci` using Node.js 22.
- Use descriptive names, small functions, and straightforward TypeScript.
- Add tests for changed behavior and meaningful failure cases.
- Before submitting, run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`.
- Never commit secrets or credentials. Run `npm audit` and investigate findings.
- Report what changed, which checks passed, and any failures or limitations.
