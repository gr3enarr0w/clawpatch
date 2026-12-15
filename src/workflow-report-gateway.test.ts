import { expect, it, vi } from "vitest";
import { registerWorkflowReportGateway } from "./workflow-report-gateway.js";
import type { WorkflowReportHost } from "./workflow-report.js";

it("registers profile-bound methods and stops an aborted request before host lookup", () => {
  type Request = { params: unknown; signal?: AbortSignal };
  const handlers = new Map<string, (r: Request) => Promise<unknown>>();
  const registerGatewayMethod = vi.fn((name: string, handler: (r: Request) => Promise<unknown>) => {
    handlers.set(name, handler);
  });
  const host = vi.fn((): WorkflowReportHost => {
    throw new Error("no authenticated host");
  });
  registerWorkflowReportGateway<Request>({ registerGatewayMethod }, host);
  expect(registerGatewayMethod).toHaveBeenNthCalledWith(
    1,
    "clawpatch.workflowReport.start",
    expect.any(Function),
    {
      scope: "operator.write",
      profileAccess: "required",
    },
  );
  expect(registerGatewayMethod).toHaveBeenNthCalledWith(
    2,
    "clawpatch.workflowReport.get",
    expect.any(Function),
    {
      scope: "operator.read",
      profileAccess: "required",
    },
  );
  const c = new AbortController();
  c.abort();
  expect(() =>
    handlers.get("clawpatch.workflowReport.start")?.({ params: {}, signal: c.signal }),
  ).toThrow();
  expect(host).not.toHaveBeenCalled();
  const request = { params: { claimant: "not an SDK identity" } };
  expect(() => handlers.get("clawpatch.workflowReport.get")?.(request)).toThrow(
    "no authenticated host",
  );
  expect(host).toHaveBeenCalledWith(request);
});
