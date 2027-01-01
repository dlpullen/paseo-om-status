import { request } from "node:http";
import type { z } from "zod";
import { memorySample, type MemoryRequest } from "../shared/memory.ts";
import {
  BRIDGE_TIMEOUT_MS,
  MAX_BRIDGE_BYTES,
  MAX_MEMORY_BYTES,
  REVISION_HEADER,
  SESSION_HEADER,
} from "../shared/wire.ts";
import { bridgeReplySchema, type OmResult } from "../shared/status.ts";

export type Target = {
  agentId: string;
  workspaceId: string;
  sessionId: string;
};
export type AgentIdentity = {
  id: string;
  provider: string;
  workspaceId?: string;
  archivedAt?: string | null;
  runtimeInfo?: { sessionId: string | null };
};
type Dependencies = {
  snapshot(agentId: string): Promise<AgentIdentity | null>;
  socketPath(agentId: string): string | undefined;
  read?: typeof readBridge;
};

export async function readAgentStatus(
  target: Target,
  deps: Dependencies,
): Promise<OmResult> {
  const result = await readVerified(target, deps, bridgeReplySchema);
  if (result.kind !== "ready") return result;
  return "inapplicable" in result.sample
    ? { kind: "inapplicable" }
    : { kind: "ready", ...result.sample };
}

export async function readAgentMemory(
  target: MemoryRequest,
  deps: Dependencies,
) {
  const { collection, scope, page, revision, detail } = target;
  const selector = detail ? `${detail.id}/${detail.offset}` : page;
  const result = await readVerified(
    target,
    deps,
    memorySample,
    `/memory/${collection}/${scope}/${selector}`,
    revision,
  );
  if (result.kind !== "ready") return result;
  const { items } = result.sample;
  if (detail && (items.length !== 1 || items[0].id !== detail.id))
    return { kind: "unavailable" as const };
  return { kind: "ready" as const, ...result.sample };
}

async function readVerified<T extends { sessionId: string; revision: string }>(
  target: Target,
  deps: Dependencies,
  schema: z.ZodType<T>,
  path = "/status",
  expectedRevision?: string,
) {
  const unavailable = { kind: "unavailable" } as const;
  const applicable = (agent: AgentIdentity | null) =>
    agent &&
    agent.id === target.agentId &&
    agent.provider === "pi" &&
    agent.workspaceId === target.workspaceId &&
    !agent.archivedAt;
  const read = deps.read ?? readBridge;
  try {
    const agent = await deps.snapshot(target.agentId);
    if (!applicable(agent)) return { kind: "inapplicable" } as const;
    const socket = deps.socketPath(target.agentId);
    if (!socket || agent?.runtimeInfo?.sessionId !== target.sessionId)
      return unavailable;

    const reply = await read(
      socket,
      target.sessionId,
      "GET",
      path,
      expectedRevision,
    );
    const sample = schema.safeParse(JSON.parse(reply.body));
    if (
      !sample.success ||
      sample.data.sessionId !== target.sessionId ||
      (expectedRevision && sample.data.revision !== expectedRevision)
    )
      return unavailable;

    const current = await deps.snapshot(target.agentId);
    if (
      !applicable(current) ||
      current?.runtimeInfo?.sessionId !== target.sessionId
    )
      return unavailable;
    const { revision } = await read(socket, target.sessionId, "HEAD");
    if (
      revision !== sample.data.revision ||
      deps.socketPath(target.agentId) !== socket
    )
      return unavailable;
    return { kind: "ready", sample: sample.data } as const;
  } catch {
    return unavailable;
  }
}

export function readBridge(
  socketPath: string,
  sessionId: string,
  method: "GET" | "HEAD",
  path = "/status",
  expectedRevision?: string,
) {
  return new Promise<{ body: string; revision: string | undefined }>(
    (resolve, reject) => {
      const req = request({
        socketPath,
        path,
        method,
        agent: false,
        headers: {
          [SESSION_HEADER]: sessionId,
          ...(expectedRevision && { [REVISION_HEADER]: expectedRevision }),
        },
      });
      const timer = setTimeout(
        () => req.destroy(new Error("OM bridge timed out")),
        BRIDGE_TIMEOUT_MS,
      );
      req.on("close", () => clearTimeout(timer));
      req.on("error", reject);
      req.on("response", (res) => {
        if (res.statusCode !== 200) {
          res.destroy();
          reject(new Error("OM bridge unavailable"));
          return;
        }
        const chunks: Buffer[] = [];
        let length = 0;
        res.on("error", reject);
        res.on("data", (chunk: Buffer) => {
          length += chunk.length;
          if (
            length > (path === "/status" ? MAX_BRIDGE_BYTES : MAX_MEMORY_BYTES)
          ) {
            res.destroy(new Error("OM bridge response too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          const revision = res.headers[REVISION_HEADER];
          resolve({
            body: Buffer.concat(chunks).toString("utf8"),
            revision: typeof revision === "string" ? revision : undefined,
          });
        });
      });
      req.end();
    },
  );
}
