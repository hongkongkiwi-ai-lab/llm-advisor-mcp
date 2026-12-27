import { describe, expect, it } from "vitest";
import { SERVER_NAME, SERVER_VERSION } from "../metadata.js";
import worker, { handleFetch } from "../worker.js";

const MCP_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
};

describe("Cloudflare Worker", () => {
  it("serves GET /health with CORS headers even when MCP_API_KEY is configured", async () => {
    const res = await worker.fetch(new Request("https://example.workers.dev/health"), {
      MCP_API_KEY: "secret-key",
    });

    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await res.json()).toEqual({
      status: "ok",
      server: SERVER_NAME,
      version: SERVER_VERSION,
      tools: 10,
    });
  });

  it("rejects non-GET requests to /health with 405", async () => {
    const res = await handleFetch(
      new Request("https://example.workers.dev/health", { method: "POST" })
    );

    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET, OPTIONS");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("handles OPTIONS CORS preflight without requiring auth", async () => {
    const res = await handleFetch(
      new Request("https://example.workers.dev/mcp", { method: "OPTIONS" }),
      { MCP_API_KEY: "secret-key" }
    );

    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
  });

  it("returns 404 with CORS headers for unknown paths", async () => {
    const res = await handleFetch(new Request("https://example.workers.dev/unknown"));

    expect(res.status).toBe(404);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("enforces optional MCP_API_KEY Bearer auth on /mcp when configured", async () => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/list",
      params: {},
    });

    const missing = await handleFetch(
      new Request("https://example.workers.dev/mcp", {
        method: "POST",
        headers: MCP_HEADERS,
        body,
      }),
      { MCP_API_KEY: "top-secret" }
    );
    expect(missing.status).toBe(401);
    expect(missing.headers.get("WWW-Authenticate")).toContain("Bearer");
    expect(missing.headers.get("Access-Control-Allow-Origin")).toBe("*");

    const wrong = await handleFetch(
      new Request("https://example.workers.dev/mcp", {
        method: "POST",
        headers: { ...MCP_HEADERS, Authorization: "Bearer wrong-key" },
        body,
      }),
      { MCP_API_KEY: "top-secret" }
    );
    expect(wrong.status).toBe(401);

    const basic = await handleFetch(
      new Request("https://example.workers.dev/mcp", {
        method: "POST",
        headers: { ...MCP_HEADERS, Authorization: "Basic dG9wLXNlY3JldA==" },
        body,
      }),
      { MCP_API_KEY: "top-secret" }
    );
    expect(basic.status).toBe(401);

    const valid = await handleFetch(
      new Request("https://example.workers.dev/mcp", {
        method: "POST",
        headers: { ...MCP_HEADERS, Authorization: "Bearer top-secret" },
        body,
      }),
      { MCP_API_KEY: "top-secret" }
    );
    expect(valid.status).toBe(200);
    expect(valid.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });

  it("handles stateless MCP initialize and tools/list over HTTP when MCP_API_KEY is unset", async () => {
    const initRes = await handleFetch(
      new Request("https://example.workers.dev/mcp", {
        method: "POST",
        headers: MCP_HEADERS,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "test-client", version: "1.0.0" },
          },
        }),
      })
    );

    expect(initRes.status).toBe(200);
    expect(initRes.headers.get("Access-Control-Allow-Origin")).toBe("*");
    const initPayload = (await initRes.json()) as {
      result?: { serverInfo?: { name: string; version: string } };
    };
    expect(initPayload.result?.serverInfo).toEqual({
      name: SERVER_NAME,
      version: SERVER_VERSION,
    });

    const listRes = await handleFetch(
      new Request("https://example.workers.dev/mcp", {
        method: "POST",
        headers: MCP_HEADERS,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {},
        }),
      })
    );

    expect(listRes.status).toBe(200);
    const listPayload = (await listRes.json()) as {
      result?: { tools?: Array<{ name: string }> };
    };
    expect(listPayload.result?.tools).toHaveLength(10);
  });
});
