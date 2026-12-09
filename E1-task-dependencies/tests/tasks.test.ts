import { test } from "node:test";
import assert from "node:assert/strict";
import { TaskStore } from "../src/tasks";

const parent = { id: "A", user: "alice", repository: "service", branch: "feature/column" };
const child = { ...parent, id: "B", branch: "feature/endpoint", parentId: "A" };
const good = { status: "COMPLETED", buildPassed: true, lintPassed: true, prBranchAvailable: true } as const;

test("submit returns a copy that cannot change the stored task", () => {
  const store = new TaskStore();
  const submitted = store.submit(parent);
  submitted.status = "COMPLETED";
  submitted.branch = "other";
  assert.equal(store.get("A").status, "READY");
  assert.equal(store.get("A").branch, "feature/column");
});

test("rejects empty dependency IDs and references to tasks not yet created", () => {
  const store = new TaskStore();
  assert.throws(() => store.submit({ ...parent, parentId: "" }), /cannot be empty/);
  assert.throws(() => store.submit({ ...parent, parentId: "B" }), /does not exist/);
  store.submit(parent);
  store.submit(child);
  assert.throws(() => store.submit({ ...parent, parentId: "B" }), /already exists/);
});

test("validates parent identity and repository", () => {
  const store = new TaskStore();
  assert.throws(() => store.submit(child), /does not exist/);
  store.submit(parent);
  assert.throws(() => store.submit({ ...child, user: "bob" }), /same user/);
  assert.throws(() => store.submit({ ...child, repository: "other" }), /same user/);
  assert.throws(() => store.submit({ ...child, id: "A" }), /already exists/);
});

test("waits for a running parent then inherits its branch exactly once", () => {
  const store = new TaskStore();
  assert.equal(store.submit(parent).status, "READY");
  store.start("A");
  assert.equal(store.submit(child).status, "BLOCKED");
  assert.throws(() => store.start("B"), /not ready/);
  assert.equal(store.release("B"), false);
  store.finish("A", good);
  assert.equal(store.release("B"), true);
  assert.equal(store.get("B").status, "READY");
  assert.equal(store.get("B").baseBranch, parent.branch);
  assert.equal(store.release("B"), false);
  store.start("B");
  assert.equal(store.get("B").status, "RUNNING");
});

test("failed and abandoned parents leave child blocked", () => {
  for (const status of ["FAILED", "ABANDONED"] as const) {
    const store = new TaskStore();
    store.submit(parent); store.start("A"); store.submit(child);
    store.finish("A", { ...good, status });
    assert.equal(store.release("B"), false);
    assert.match(store.get("B").reason!, new RegExp(status.toLowerCase()));
  }
});

test("missing checks or branch keep child blocked", () => {
  for (const result of [
    { ...good, buildPassed: false },
    { ...good, lintPassed: false },
    { ...good, prBranchAvailable: false }
  ]) {
    const store = new TaskStore();
    store.submit(parent); store.start("A"); store.submit(child); store.finish("A", result);
    assert.equal(store.release("B"), false);
    assert.equal(store.get("B").status, "BLOCKED");
    assert.ok(store.get("B").reason);
  }
});
