import { describe, expect, it, vi } from "vitest";
import { createWorkflowReport, type WorkflowReportReceipt } from "./workflow-report.js";

const scope = {
  version: 1,
  runId: "run-1",
  repositoryId: "local:repo-1",
  operationId: "report-1",
  baseCommit: "a".repeat(40),
  commit: "b".repeat(40),
  gitTree: "c".repeat(40),
  snapshotSha256: "d".repeat(64),
  policySha256: "e".repeat(64),
};

function fixture(complete = true) {
  const entries = new Map<string, { id: string; done: Promise<WorkflowReportReceipt> }>();
  const host = {
    authorize: vi.fn(async () => {}),
    scan: vi.fn(async () => ({
      reportSha256: "f".repeat(64),
      outcome: "clean" as const,
      evidenceRef: "evidence:lint-1",
      complete,
    })),
    async runOnce(key: string, id: string, run: () => Promise<WorkflowReportReceipt>) {
      const current = entries.get(key);
      if (current && current.id !== id) throw new Error("conflicting scope");
      if (current) return current.done;
      const done = Promise.resolve().then(run);
      entries.set(key, { id, done });
      return done;
    },
    async get(key: string, id: string) {
      const entry = entries.get(key);
      if (entry && entry.id !== id) throw new Error("conflicting scope");
      return entry?.done ?? null;
    },
  };
  return { host, app: createWorkflowReport(host) };
}

describe("workflow report", () => {
  it("joins concurrent retries and recovers the same receipt without a second scan", async () => {
    const { host, app } = fixture();
    const [a, b] = await Promise.all([app.start(scope), app.start(scope)]);
    expect(a).toEqual(b);
    expect(a).toMatchObject({
      ...scope,
      appId: "clawpatch",
      status: "completed",
      outcome: "clean",
    });
    expect(a).not.toHaveProperty("scope");
    expect(await app.get(scope)).toEqual(a);
    expect(host.scan).toHaveBeenCalledTimes(1);
    await expect(app.start({ ...scope, commit: "0".repeat(40) })).rejects.toThrow(
      "conflicting scope",
    );
  });

  it("fails closed for incomplete detector coverage", async () => {
    const { app } = fixture(false);
    expect(await app.start(scope)).toHaveProperty("status", "incomplete");
  });

  it("does not accept paths or dispatch without authorization", async () => {
    const { host, app } = fixture();
    await expect(app.start({ ...scope, checkout: "/tmp/source" })).rejects.toThrow();
    host.authorize.mockRejectedValueOnce(new Error("not approved"));
    await expect(app.start(scope)).rejects.toThrow("not approved");
    expect(host.scan).not.toHaveBeenCalled();
  });
});
