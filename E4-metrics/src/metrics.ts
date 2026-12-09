interface EventBase {
  eventId: string;
  taskId: string;
  timestamp: string;
}

export type MetricEvent =
  | (EventBase & { type: "TASK_SUBMITTED"; userId: string; agentId: string })
  | (EventBase & { type: "TOKEN_USAGE"; attemptId: string; userId: string; agentId: string; inputTokens: number; outputTokens: number; cost: number })
  | (EventBase & { type: "PR_CREATED"; prId: string })
  | (EventBase & { type: "PR_MERGED"; prId: string })
  | (EventBase & { type: "HUMAN_EDIT"; prId: string; humanEdited: boolean });

export interface WeeklyUsage {
  userId: string;
  agentId: string;
  week: string;
  inputTokens: number;
  outputTokens: number;
}

function weekStart(timestamp: string): string {
  const date = new Date(timestamp);
  const day = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - day);
  return date.toISOString().slice(0, 10);
}

function validTimestamp(value: string): boolean {
  if (typeof value !== "string") return false;
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!parts) return false;
  const [, year, month, day, hour, minute, second, zone] = parts;
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (m < 1 || m > 12 || d < 1 || d > days[m - 1] ||
      Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return false;
  if (zone !== "Z" && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4, 6)) > 59)) return false;
  return Number.isFinite(Date.parse(value));
}

function requireId(value: string, name: string): void {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${name} must be a non-empty string`);
  }
}

export class MetricsCollector {
  // The ID identifies a delivery, so a retry of that delivery is ignored.
  private events = new Map<string, MetricEvent>();
  private prTasks = new Map<string, string>();

  add(event: MetricEvent): void {
    requireId(event.eventId, "eventId");
    if (this.events.has(event.eventId)) return;
    requireId(event.taskId, "taskId");
    if (!validTimestamp(event.timestamp)) {
      throw new Error("timestamp must be a valid ISO 8601 date-time with timezone");
    }
    if (event.type === "TASK_SUBMITTED" || event.type === "TOKEN_USAGE") {
      requireId(event.userId, "userId");
      requireId(event.agentId, "agentId");
    }
    if (event.type === "TOKEN_USAGE") requireId(event.attemptId, "attemptId");
    if (event.type === "PR_CREATED" || event.type === "PR_MERGED" || event.type === "HUMAN_EDIT") {
      requireId(event.prId, "prId");
      const owner = this.prTasks.get(event.prId);
      if (owner !== undefined && owner !== event.taskId) {
        throw new Error(`PR ${event.prId} is already associated with another task`);
      }
    }
    if (event.type === "TOKEN_USAGE" &&
      [event.inputTokens, event.outputTokens, event.cost].some(value => !Number.isFinite(value) || value < 0)) {
      throw new Error("Usage values must be non-negative numbers");
    }
    this.events.set(event.eventId, { ...event });
    if (event.type === "PR_CREATED" || event.type === "PR_MERGED" || event.type === "HUMAN_EDIT") {
      this.prTasks.set(event.prId, event.taskId);
    }
  }

  report() {
    const events = [...this.events.values()];
    const merged = new Map<string, string>();
    const edits = new Map<string, boolean>();
    const created = new Map<string, number>();
    const submitted = new Map<string, number>();
    const weekly = new Map<string, WeeklyUsage>();

    for (const event of events) {
      if (event.type === "PR_MERGED") {
        merged.set(event.prId, event.taskId);
      } else if (event.type === "HUMAN_EDIT") {
        // Any known human edit wins, even if events arrive out of order.
        edits.set(event.prId, edits.get(event.prId) === true || event.humanEdited);
      } else if (event.type === "TASK_SUBMITTED") {
        const time = Date.parse(event.timestamp);
        submitted.set(event.taskId, Math.min(submitted.get(event.taskId) ?? time, time));
      } else if (event.type === "PR_CREATED") {
        const time = Date.parse(event.timestamp);
        created.set(event.taskId, Math.min(created.get(event.taskId) ?? time, time));
      } else {
        const week = weekStart(event.timestamp);
        const key = JSON.stringify([event.userId, event.agentId, week]);
        const total = weekly.get(key) ?? { userId: event.userId, agentId: event.agentId, week, inputTokens: 0, outputTokens: 0 };
        total.inputTokens += event.inputTokens;
        total.outputTokens += event.outputTokens;
        weekly.set(key, total);
      }
    }

    let noHumanEdits = 0;
    let unknownEdits = 0;
    for (const prId of merged.keys()) {
      if (!edits.has(prId)) unknownEdits++;
      else if (edits.get(prId) === false) noHumanEdits++;
    }

    // Include every billed attempt, including failures, for tasks that eventually
    // produced a merged PR. Multiple merged PRs from one task share that cost.
    const mergedTasks = new Set(merged.values());
    const cost = events.reduce((sum, event) =>
      sum + (event.type === "TOKEN_USAGE" && mergedTasks.has(event.taskId) ? event.cost : 0), 0);
    const firstPrSeconds: Record<string, number | null> = Object.create(null);
    for (const [taskId, start] of submitted) {
      const first = created.get(taskId);
      firstPrSeconds[taskId] = first === undefined || first < start ? null : (first - start) / 1000;
    }

    // Reports are recalculated from events, so a late merge appears on the next call.
    return {
      mergedPrs: merged.size,
      noHumanEdits,
      unknownEdits,
      noHumanEditPercentage: merged.size === 0 ? null : noHumanEdits / merged.size * 100,
      costPerMergedPr: merged.size === 0 ? null : cost / merged.size,
      weeklyUsage: [...weekly.values()],
      firstPrSeconds
    };
  }
}
