/**
 * Smoke test against the real `azure-devops-node-api` package (unmocked),
 * without network. The behavioural provider tests mock the SDK wholesale,
 * so this is what catches an SDK major that renames or drops a method the
 * provider calls, or that breaks client construction (URL parsing, auth
 * handler wiring) in its typed-rest-client transport.
 */

import * as azdev from "azure-devops-node-api";
import { GitApi } from "azure-devops-node-api/GitApi.js";
import { WorkItemTrackingApi } from "azure-devops-node-api/WorkItemTrackingApi.js";
import { describe, expect, it } from "vitest";

const ORG_URL = "https://dev.azure.com/contoso";

describe("azure-devops-node-api surface used by the provider", () => {
  it("builds a bearer handler that sets the Authorization header", () => {
    const handler = azdev.getBearerHandler("tok");
    const options = { host: "dev.azure.com", headers: {} as Record<string, string> };
    handler.prepareRequest(options);
    expect(options.headers["Authorization"]).toBe("Bearer tok");
  });

  it("constructs a WebApi connection for an org url", () => {
    const handler = azdev.getBearerHandler("tok");
    const conn = new azdev.WebApi(ORG_URL, handler);
    expect(conn.serverUrl).toBe(ORG_URL);
    expect(conn.authHandler).toBe(handler);
    expect(typeof conn.getWorkItemTrackingApi).toBe("function");
    expect(typeof conn.getGitApi).toBe("function");
  });

  it("exposes every work-item and git method the provider calls", () => {
    const handlers = [azdev.getBearerHandler("tok")];
    const wit = new WorkItemTrackingApi(ORG_URL, handlers);
    const git = new GitApi(ORG_URL, handlers);

    for (const method of [
      "queryByWiql",
      "getWorkItem",
      "getWorkItems",
      "updateWorkItem",
      "createWorkItem",
      "createAttachment",
      "addComment",
      "getComments",
    ] as const) {
      expect(typeof wit[method], `WorkItemTrackingApi.${method}`).toBe("function");
    }
    for (const method of [
      "getPullRequestById",
      "getPullRequestIterations",
      "getPullRequestIterationChanges",
    ] as const) {
      expect(typeof git[method], `GitApi.${method}`).toBe("function");
    }
  });
});
