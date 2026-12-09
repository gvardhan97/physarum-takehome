# Physarum take-home

This standalone TypeScript project demonstrates task dependencies (E1), metrics (E4), and quality gates (D2).

Use Node.js 22 and run:

```sh
npm install
npm run lint
npm run typecheck
npm test
npm run build
```

E1 stores tasks in memory. Submit task A, then submit B with A's ID. B stays blocked until A completes, its build and lint pass, and its PR source branch is available. Releasing B records A's branch as B's base. A failed or abandoned parent leaves B blocked with a reason.

The synchronous claim prevents duplicate release only within one Node process. Multiple servers need shared storage and an atomic conditional update. This demonstration does not create actual branches, run agents, or persist tasks across restarts. Each parent must already exist when its child is created, and dependencies cannot be changed later. Following parent links therefore always leads to an older task, so they cannot form a cycle.

E4's in-memory collector accepts submission, usage, PR creation, merge, and human-edit events. Call `add(event)` and then `report()`. Event IDs deduplicate repeated deliveries. Each distinct usage event represents a billed model call, so failed and successful attempts both contribute. PR IDs must be globally unique, for example `owner/repo#123`, and consistently associated with the same task.

The report counts distinct merged PRs. The clean percentage divides confirmed PRs without human edits by all merged PRs and shows unknown edit status separately. A `HUMAN_EDIT` event with `humanEdited: false` represents a completed check finding no human edits; missing evidence is unknown. Any confirmed human edit wins over a no-edit result. Cost per merged PR includes all recorded attempt costs for tasks with at least one merged PR, divided by the number of distinct merged PRs. Missing costs are not estimated.

Weekly token totals use UTC weeks beginning Monday. First-PR time uses the earliest creation event for each submitted task; missing or inconsistent dates produce `null`. A report called before a merge updates on the next call once the merge event arrives.

Production use requires persistent shared storage, actual model-provider usage events, GitHub integration for PR creation, merge and human edits, and reliable event processing across servers. The standalone collector connects to none of those services. Events must have stable unique IDs, truthful edit assessments, and consistent task and PR associations.

## D2 quality gates

`AGENTS.md` gives coding agents concise repository instructions. It should contain stable commands, conventions and boundaries. Keep secrets, personal paths and temporary instructions out of it.

Before asking someone to review an agent's PR, run lint, type checking, tests and build locally, and inspect the change. The same checks and `npm audit` run in GitHub Actions for human and agent PRs. Require the quality job and human review in GitHub branch protection before merging; the workflow alone does not configure those settings.

Passing checks do not establish that the change solves the right problem or is safe in every situation. A human reviewer should examine the behavior, risks and tests. The workflow runs Gitleaks to scan for secrets. A production repository could also add integration tests with real services, code security analysis and dependency-update automation.
