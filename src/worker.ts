import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { InMemoryCache } from "./data/cache.js";
import { ModelRegistry } from "./data/registry.js";
import { SERVER_NAME, SERVER_VERSION } from "./metadata.js";
import { registerCompareProvidersTool } from "./tools/compare-providers.js";
import { registerCompareTool } from "./tools/compare.js";
import { registerEstimateTool } from "./tools/estimate.js";
import { registerListTopTool } from "./tools/list-top.js";
import { registerModelInfoTool } from "./tools/model-info.js";
import { registerNewModelsTool } from "./tools/new-models.js";
import { registerProvidersTool } from "./tools/providers.js";
import { registerRecommendTool } from "./tools/recommend.js";
import { registerSearchTool } from "./tools/search.js";
import { registerSlugsTool } from "./tools/slugs.js";

export interface WorkerEnv {
  MCP_API_KEY?: string;
}

const TOOL_COUNT = 10;

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version",
};

const sharedCache = new InMemoryCache();
const sharedRegistry = new ModelRegistry(sharedCache);

export function createServer(registry: ModelRegistry = sharedRegistry): McpServer {
  const server = new McpServer({
    name: SERVER_NAME,
    version: SERVER_VERSION,
  });

  registerModelInfoTool(server, registry);
  registerListTopTool(server, registry);
  registerCompareTool(server, registry);
  registerRecommendTool(server, registry);
  registerSearchTool(server, registry);
  registerProvidersTool(server, registry);
  registerEstimateTool(server, registry);
  registerNewModelsTool(server, registry);
  registerSlugsTool(server, registry);
  registerCompareProvidersTool(server, registry);

  return server;
}

export function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function jsonResponse(body: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const [digestA, digestB] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const bytesA = new Uint8Array(digestA);
  const bytesB = new Uint8Array(digestB);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

export async function isAuthorized(request: Request, apiKey: string | undefined): Promise<boolean> {
  if (!apiKey) {
    return true;
  }
  const authHeader = request.headers.get("Authorization");
  if (!authHeader) {
    return false;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authHeader.trim());
  if (!match || !match[1]) {
    return false;
  }
  return constantTimeEqual(match[1], apiKey);
}

export async function handleFetch(
  request: Request,
  env: WorkerEnv = {},
  registry: ModelRegistry = sharedRegistry
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: CORS_HEADERS,
    });
  }

  const { pathname } = new URL(request.url);

  if (pathname === "/health") {
    if (request.method !== "GET") {
      return jsonResponse({ error: "method_not_allowed" }, 405, {
        Allow: "GET, OPTIONS",
      });
    }
    return jsonResponse({
      status: "ok",
      server: SERVER_NAME,
      version: SERVER_VERSION,
      tools: TOOL_COUNT,
    });
  }

  if (pathname === "/mcp") {
    if (!(await isAuthorized(request, env.MCP_API_KEY))) {
      return jsonResponse(
        { error: "unauthorized", message: "Valid Bearer token required" },
        401,
        { "WWW-Authenticate": `Bearer realm="${SERVER_NAME}"` }
      );
    }

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    const server = createServer(registry);

    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request);
      return withCors(response);
    } finally {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  }

  return jsonResponse({ error: "not_found" }, 404);
}

export default {
  fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleFetch(request, env);
  },
};
