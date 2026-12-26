/* SHUZI-PATCH
 */
import { toLightdashError } from "./errors";
import { classifyEndpoint } from "./registry";

export type LightdashApiRequest = {
  method: "GET" | "DELETE" | "POST" | "PATCH" | "PUT";
  url: string;
  body?: BodyInit | null;
  headers?: Record<string, string>;
  version?: "v1" | "v2";
  signal?: AbortSignal;
};

export class LightdashEndpointError extends Error {
  readonly kind: "planned" | "unsupported" | "unknown";

  constructor(kind: "planned" | "unsupported" | "unknown", message: string) {
    super(message);
    this.name = "LightdashEndpointError";
    this.kind = kind;
  }
}

type Handler = (req: LightdashApiRequest) => Promise<unknown>;
const handlers = new Map<string, Handler>();

export function registerHandler(rulePath: string, handler: Handler): () => void {
  const rule = classifyEndpoint(rulePath.replace(/\*\*/g, "x").replace(/\*/g, "x"));
  if (!rule || rule.status !== "planned" || rule.path !== rulePath) {
    throw new Error(`只能给已规划的规则登记实现：${rulePath}`);
  }
  handlers.set(rulePath, handler);
  return () => handlers.delete(rulePath);
}

function route(req: LightdashApiRequest): Handler {
  const path = req.url.split("?")[0];
  const rule = classifyEndpoint(path);
  if (!rule) {
    throw new LightdashEndpointError(
      "unknown",
      `报表请求暂未接入：${req.method} ${req.url}。请联系管理员检查报表服务配置。`,
    );
  }
  if (rule.status === "unsupported") {
    throw new LightdashEndpointError(
      "unsupported",
      `该功能不在本系统范围内（${rule.reason}）：${req.method} ${path}`,
    );
  }
  const handler = handlers.get(rule.path);
  if (!handler) {
    throw new LightdashEndpointError(
      "planned",
      `接口规划在里程碑 ${rule.milestone}，尚未实现：${req.method} ${path}`,
    );
  }
  return handler;
}



export async function dispatchLightdashApi<T>(req: LightdashApiRequest): Promise<T> {
  try {
    const result = await route(req)(req);


    return (result === undefined ? undefined : JSON.parse(JSON.stringify(result))) as T;
  } catch (e) {
    throw toLightdashError(e);
  }
}

export async function dispatchLightdashApiStream(req: LightdashApiRequest): Promise<Response> {
  try {
    const result = await route(req)(req);
    if (!(result instanceof Response))
      throw new Error(`流式接口的实现必须返回 Response：${req.url}`);
    return result;
  } catch (e) {
    throw toLightdashError(e);
  }
}
