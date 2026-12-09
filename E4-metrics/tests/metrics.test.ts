import { test } from "node:test";
import assert from "node:assert/strict";
import { MetricEvent, MetricsCollector } from "../src/metrics";

const time = "2026-12-07T10:00:00Z";
const submit: MetricEvent = { type: "TASK_SUBMITTED", eventId: "s", taskId: "A", userId: "alice", agentId: "coder", timestamp: time };
const usage: MetricEvent = { type: "TOKEN_USAGE", eventId: "u1", taskId: "A", attemptId: "1", userId: "alice", agentId: "coder", timestamp: time, inputTokens: 100, outputTokens: 20, cost: 4 };
const created: MetricEvent = { type: "PR_CREATED", eventId: "p", taskId: "A", prId: "repo/1", timestamp: "2026-12-07T10:12:00Z" };

test("late merges, duplicate deliveries and distinct retries", () => {
  const collector = new MetricsCollector();
  collector.add(created);
  collector.add(submit);
  collector.add(usage);
  collector.add(usage);
  collector.add({ ...usage, eventId: "u2", attemptId: "2", cost: 6 });
  let report = collector.report();
  assert.equal(report.mergedPrs, 0);
  assert.equal(report.costPerMergedPr, null);
  assert.equal(report.firstPrSeconds.A, 720);
  assert.equal(report.weeklyUsage[0].inputTokens, 200);
  collector.add({ type: "PR_MERGED", eventId: "m", taskId: "A", prId: "repo/1", timestamp: "2026-12-08T10:00:00Z" });
  collector.add({ type: "PR_MERGED", eventId: "m2", taskId: "A", prId: "repo/1", timestamp: "2026-12-08T10:00:00Z" });
  report = collector.report();
  assert.equal(report.mergedPrs, 1);
  assert.equal(report.costPerMergedPr, 10);
  assert.equal(report.unknownEdits, 1);
});

test("distinguishes human edits, confirmed clean, and unknown PRs", () => {
  const collector = new MetricsCollector();
  for (const prId of ["1", "2", "3"]) {
    collector.add({ type: "PR_MERGED", eventId: "merge" + prId, taskId: "A", prId, timestamp: time });
  }
  collector.add({ type: "HUMAN_EDIT", eventId: "clean", taskId: "A", prId: "1", humanEdited: false, timestamp: time });
  collector.add({ type: "HUMAN_EDIT", eventId: "edited", taskId: "A", prId: "2", humanEdited: true, timestamp: time });
  collector.add({ type: "HUMAN_EDIT", eventId: "later-clean", taskId: "A", prId: "2", humanEdited: false, timestamp: time });
  const report = collector.report();
  assert.equal(report.noHumanEdits, 1);
  assert.equal(report.unknownEdits, 1);
  assert.ok(Math.abs(report.noHumanEditPercentage! - 100 / 3) < 0.000001);
});

test("groups token usage by user, agent, and UTC Monday", () => {
  const collector = new MetricsCollector();
  collector.add({ ...usage, timestamp: "2026-12-06T23:59:00Z" });
  collector.add({ ...usage, eventId: "monday", timestamp: "2026-12-07T00:00:00Z" });
  collector.add({ ...usage, eventId: "other-user", userId: "bob" });
  collector.add({ ...usage, eventId: "other-agent", agentId: "reviewer" });
  const rows = collector.report().weeklyUsage;
  assert.equal(rows.length, 4);
  assert.equal(rows[0].week, "2026-11-30");
  assert.equal(rows[1].week, "2026-12-07");
  assert.equal(rows[1].outputTokens, 20);
});

test("uses earliest PR creation and safely reports missing or inconsistent dates", () => {
  const collector = new MetricsCollector();
  collector.add(submit);
  assert.equal(collector.report().firstPrSeconds.A, null);
  collector.add({ ...created, eventId: "later", prId: "repo/2", timestamp: "2026-12-07T10:30:00Z" });
  collector.add(created);
  assert.equal(collector.report().firstPrSeconds.A, 720);
  collector.add({ ...created, eventId: "early", timestamp: "2026-12-07T09:00:00Z" });
  assert.equal(collector.report().firstPrSeconds.A, null);
});

test("rejects invalid usage and copies accepted events", () => {
  const collector = new MetricsCollector();
  assert.throws(() => collector.add({ ...usage, inputTokens: -1 }), /non-negative/);
  const mutable = { ...usage };
  collector.add(mutable);
  mutable.inputTokens = 999;
  assert.equal(collector.report().weeklyUsage[0].inputTokens, 100);
});

test("rejects empty identifiers for each kind of event", () => {
  const collector = new MetricsCollector();
  for (const event of [
    { ...submit, eventId: " " }, { ...submit, taskId: "" },
    { ...submit, userId: " " }, { ...submit, agentId: "" },
    { ...usage, userId: "" }, { ...usage, agentId: "" }, { ...usage, attemptId: "" },
    { ...created, prId: "" },
    { type: "PR_MERGED", eventId: "m", taskId: "A", prId: " ", timestamp: time } as const,
    { type: "HUMAN_EDIT", eventId: "e", taskId: "A", prId: "", humanEdited: false, timestamp: time } as const
  ]) {
    assert.throws(() => collector.add(event), /non-empty string/);
  }
});

test("requires a valid calendar timestamp with an explicit timezone", () => {
  const collector = new MetricsCollector();
  for (const timestamp of ["2026-12-07T10:00:00", "2026-02-30T10:00:00Z", "2026-13-01T00:00:00Z", "2026-12-01T24:00:00Z", "not a date", "2026-01-01T10:00:00+24:00"]) {
    assert.throws(() => collector.add({ ...usage, eventId: timestamp, timestamp }), /timestamp/);
  }
  collector.add({ ...usage, eventId: "offset", timestamp: "2026-12-07T00:30:00+01:00" });
  assert.equal(collector.report().weeklyUsage[0].week, "2026-11-30");
  collector.add({ ...usage, eventId: "leap", timestamp: "2024-02-29T00:00:00Z" });
});

test("rejects PR ownership changes even when events arrive out of order", () => {
  const collector = new MetricsCollector();
  collector.add({ type: "HUMAN_EDIT", eventId: "edit", taskId: "A", prId: "repo/1", timestamp: time, humanEdited: false });
  assert.throws(() => collector.add({ ...created, taskId: "B" }), /already associated with another task/);
  collector.add(created);
  assert.equal(collector.report().mergedPrs, 0);
});

test("counts multiple merged PRs for one task without repeating its cost", () => {
  const collector = new MetricsCollector();
  collector.add(usage);
  for (const prId of ["repo/1", "repo/2"]) {
    collector.add({ type: "PR_MERGED", eventId: prId, taskId: "A", prId, timestamp: time });
  }
  const report = collector.report();
  assert.equal(report.mergedPrs, 2);
  assert.equal(report.costPerMergedPr, 2);
  assert.equal(report.unknownEdits, 2);
});
