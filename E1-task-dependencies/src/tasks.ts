export type Status = "READY" | "BLOCKED" | "RUNNING" | "COMPLETED" | "FAILED" | "ABANDONED";

export interface Task {
  id: string;
  user: string;
  repository: string;
  branch: string;
  parentId?: string;
  baseBranch?: string;
  status: Status;
  reason?: string;
  buildPassed?: boolean;
  lintPassed?: boolean;
  prBranchAvailable?: boolean;
}

export interface Submission {
  id: string;
  user: string;
  repository: string;
  branch: string;
  parentId?: string;
}

export class TaskStore {
  private tasks = new Map<string, Task>();

  submit(input: Submission): Task {
    if (!input.id || !input.user || !input.repository || !input.branch) throw new Error("Task fields are required");
    if (this.tasks.has(input.id)) throw new Error("Task already exists");
    if (input.parentId !== undefined) {
      if (input.parentId.trim() === "") throw new Error("Parent task ID cannot be empty");
      const parent = this.tasks.get(input.parentId);
      if (!parent) throw new Error("Parent task does not exist");
      if (parent.user !== input.user || parent.repository !== input.repository) {
        throw new Error("Parent must belong to the same user and repository");
      }
    }
    const task: Task = {
      ...input,
      status: input.parentId !== undefined ? "BLOCKED" : "READY",
      ...(input.parentId !== undefined && { reason: "Waiting for parent" })
    };
    this.tasks.set(task.id, task);
    return { ...task };
  }

  get(id: string): Task {
    const task = this.tasks.get(id);
    if (!task) throw new Error("Task does not exist");
    return { ...task };
  }

  start(id: string): void {
    const task = this.require(id);
    if (task.status !== "READY") throw new Error("Task is not ready");
    task.status = "RUNNING";
  }

  finish(id: string, result: {
    status: "COMPLETED" | "FAILED" | "ABANDONED";
    buildPassed: boolean;
    lintPassed: boolean;
    prBranchAvailable: boolean;
  }): void {
    const task = this.require(id);
    if (task.status !== "RUNNING") throw new Error("Task is not running");
    Object.assign(task, result);
  }

  release(id: string): boolean {
    const task = this.require(id);
    if (task.status !== "BLOCKED" || task.parentId === undefined) return false;
    const parent = this.require(task.parentId);
    if (parent.status === "FAILED" || parent.status === "ABANDONED") {
      task.reason = `Parent ${parent.status.toLowerCase()}`;
      return false;
    }
    if (parent.status !== "COMPLETED") {
      task.reason = "Waiting for parent";
      return false;
    }
    if (!parent.buildPassed || !parent.lintPassed) {
      task.reason = "Parent build and lint must pass";
      return false;
    }
    if (!parent.prBranchAvailable) {
      task.reason = "Parent PR branch is unavailable";
      return false;
    }
    task.baseBranch = parent.branch;
    task.status = "READY";
    delete task.reason;
    return true;
  }

  private require(id: string): Task {
    const task = this.tasks.get(id);
    if (!task) throw new Error("Task does not exist");
    return task;
  }
}
