import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { createWorkflowReportLedger } from "./workflow-report-ledger.js";
import { createWorkflowReport } from "./workflow-report.js";

it("recovers a completed receipt and never replays an unresolved claim after reopening", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "report-ledger-")));
  const scope = {
    version: 1,
    runId: "run",
    repositoryId: "local:repo",
    operationId: "op",
    baseCommit: "a".repeat(40),
    commit: "b".repeat(40),
    gitTree: "c".repeat(40),
    snapshotSha256: "d".repeat(64),
    policySha256: "e".repeat(64),
  };
  const scan = vi.fn(async () => ({
    outcome: "clean" as const,
    complete: true,
    reportSha256: "f".repeat(64),
    evidenceRef: "local:report",
  }));
  const app = async () =>
    createWorkflowReport({
      ...(await createWorkflowReportLedger(root)),
      async authorize() {},
      scan,
    });
  try {
    const first = await app();
    const receipt = await first.start(scope);
    const lost = { ...scope, operationId: "lost" };
    scan.mockRejectedValueOnce(new Error("lost"));
    await expect(first.start(lost)).rejects.toThrow("lost");
    const next = await app();
    expect(await next.start(scope)).toEqual(receipt);
    await expect(next.get(lost)).rejects.toThrow("unresolved");
    await expect(next.start(lost)).rejects.toThrow("unresolved");
    expect(scan).toHaveBeenCalledTimes(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
