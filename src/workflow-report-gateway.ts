import { createWorkflowReport, type WorkflowReportHost } from "./workflow-report.js";

// This adapter is not auto-enabled. Native composition must supply a host
// bound to the SDK-authenticated requester for each request.
export function workflowReportGateway<Request extends { params: unknown }>(
  hostFor: (request: Request) => WorkflowReportHost,
) {
  return {
    "clawpatch.workflowReport.start": (request: Request) =>
      createWorkflowReport(hostFor(request)).start(request.params),
    "clawpatch.workflowReport.get": (request: Request) =>
      createWorkflowReport(hostFor(request)).get(request.params),
  };
}

type GatewayRequest = { params: unknown; signal?: AbortSignal };
type GatewayOptions = { scope: "operator.read" | "operator.write"; profileAccess: "required" };
type Registrar<Request extends GatewayRequest> = {
  registerGatewayMethod(
    name: string,
    handler: (request: Request) => Promise<unknown>,
    options: GatewayOptions,
  ): void;
};

export function registerWorkflowReportGateway<Request extends GatewayRequest>(
  api: Registrar<Request>,
  authenticatedHostFor: (request: Request) => WorkflowReportHost,
) {
  const methods = workflowReportGateway((request: Request) => {
    request.signal?.throwIfAborted();
    const host = authenticatedHostFor(request);
    return {
      runOnce: host.runOnce.bind(host),
      get: host.get.bind(host),
      async authorize(scope, action) {
        request.signal?.throwIfAborted();
        await host.authorize(scope, action);
        request.signal?.throwIfAborted();
      },
      async scan(scope, appJobId) {
        request.signal?.throwIfAborted();
        const report = await host.scan(scope, appJobId);
        request.signal?.throwIfAborted();
        return report;
      },
    };
  });
  api.registerGatewayMethod(
    "clawpatch.workflowReport.start",
    methods["clawpatch.workflowReport.start"],
    {
      scope: "operator.write",
      profileAccess: "required",
    },
  );
  api.registerGatewayMethod(
    "clawpatch.workflowReport.get",
    methods["clawpatch.workflowReport.get"],
    {
      scope: "operator.read",
      profileAccess: "required",
    },
  );
}
