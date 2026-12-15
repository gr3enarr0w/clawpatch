import { createHash } from "node:crypto";
import { z } from "zod";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const id = z
  .string()
  .min(1)
  .max(256)
  .regex(/^[A-Za-z0-9_.:/-]+$/);

export const workflowReportScope = z.strictObject({
  version: z.literal(1),
  runId: id,
  repositoryId: z
    .string()
    .max(256)
    .regex(/^[A-Za-z0-9_.-]+:[A-Za-z0-9_.:/-]+$/),
  baseCommit: oid,
  commit: oid,
  gitTree: oid,
  snapshotSha256: sha,
  policySha256: sha,
  operationId: id,
});
export type WorkflowReportScope = Readonly<z.infer<typeof workflowReportScope>>;

const resultSchema = z.strictObject({
  reportSha256: sha,
  outcome: z.enum(["clean", "findings", "incomplete"]),
  evidenceRef: id,
  complete: z.boolean(),
});
type ScannerResult = z.infer<typeof resultSchema>;
const receiptFields = workflowReportScope.extend({
  appId: z.literal("clawpatch"),
  appJobId: sha,
  reportSha256: sha,
  evidenceRef: id,
});
const receiptSchema = z.discriminatedUnion("status", [
  receiptFields.extend({ status: z.literal("completed"), outcome: z.enum(["clean", "findings"]) }),
  receiptFields.extend({ status: z.literal("incomplete") }),
]);
export type WorkflowReportReceipt = Readonly<z.infer<typeof receiptSchema>>;

export type WorkflowReportHost = {
  authorize(scope: WorkflowReportScope, action: "start" | "get"): Promise<void>;
  // Durable host store: atomically reject conflicting scopes for the same operation key,
  // join an in-flight request, or return its recorded receipt. Never replay an
  // ambiguous dispatch after restart; recover by appJobId or report incomplete.
  runOnce(
    operationKey: string,
    appJobId: string,
    run: () => Promise<WorkflowReportReceipt>,
  ): Promise<WorkflowReportReceipt>;
  get(operationKey: string, appJobId: string): Promise<WorkflowReportReceipt | null>;
  // Resolve only owner-pinned Git bytes and policy by this scope; accept no
  // user path, environment, command, or scanner configuration.
  scan(scope: WorkflowReportScope, appJobId: string): Promise<ScannerResult>;
};

const hash = (data: unknown) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

function identity(input: unknown) {
  const scope = Object.freeze(workflowReportScope.parse(input));
  if (
    scope.baseCommit.length !== scope.commit.length ||
    scope.gitTree.length !== scope.commit.length
  ) {
    throw new Error("Inconsistent Git object formats");
  }
  const operationKey = hash(["clawpatch", scope.repositoryId, scope.runId, scope.operationId]);
  const appJobId = hash(["clawpatch", scope]);
  return { scope, operationKey, appJobId };
}

function verifyReceipt(
  receipt: WorkflowReportReceipt,
  scope: WorkflowReportScope,
  appJobId: string,
) {
  const parsed = receiptSchema.parse(receipt);
  const saved = workflowReportScope.parse(
    Object.fromEntries(
      Object.keys(scope).map((key) => [key, parsed[key as keyof WorkflowReportScope]]),
    ),
  );
  if (parsed.appJobId !== appJobId || hash(saved) !== hash(scope)) {
    throw new Error("Report receipt does not match this Clawpatch job");
  }
  return Object.freeze(parsed);
}

export function createWorkflowReport(host: WorkflowReportHost) {
  return {
    async start(input: unknown) {
      const { scope, operationKey, appJobId } = identity(input);
      await host.authorize(scope, "start");
      const result = await host.runOnce(operationKey, appJobId, async () => {
        await host.authorize(scope, "start");
        const { reportSha256, outcome, evidenceRef, complete } = resultSchema.parse(
          await host.scan(scope, appJobId),
        );
        await host.authorize(scope, "get");
        const receipt = {
          ...scope,
          appId: "clawpatch" as const,
          appJobId,
          reportSha256,
          evidenceRef,
        };
        return Object.freeze(
          complete && outcome !== "incomplete"
            ? { ...receipt, status: "completed" as const, outcome }
            : { ...receipt, status: "incomplete" as const },
        );
      });
      await host.authorize(scope, "get");
      return verifyReceipt(result, scope, appJobId);
    },
    async get(input: unknown) {
      const { scope, operationKey, appJobId } = identity(input);
      await host.authorize(scope, "get");
      const result = await host.get(operationKey, appJobId);
      return result === null ? null : verifyReceipt(result, scope, appJobId);
    },
  };
}
