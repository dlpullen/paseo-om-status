import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
import { identitySchema, targetSchema } from "./status.ts";
import { MAX_CONTENT, PAGE_SIZE } from "./wire.ts";

const memoryId = z.string().regex(/^[a-f0-9]{12}$/);
export const memoryRequest = targetSchema
  .extend({
    revision: identitySchema.shape.revision,
    collection: z.enum(["observations", "reflections"]),
    scope: z.enum(["active", "recorded", "visible"]),
    page: z.int().min(0).max(999999),
    detail: z
      .object({ id: memoryId, offset: z.int().min(0).max(999999999) })
      .optional(),
  })
  .refine(
    ({ collection, scope }) =>
      collection !== "reflections" || scope !== "active",
  );

const item = z.object({
  id: memoryId,
  content: z.string().min(1).max(MAX_CONTENT),
  clipped: z.boolean(),
  tokenCount: z.number().nonnegative(),
});
export const memorySample = identitySchema.extend({
  total: z.int().nonnegative(),
  items: z
    .array(
      z.union([
        item.extend({
          timestamp: z.string().max(64),
          relevance: z.enum(["low", "medium", "high", "critical"]),
          dropped: z.boolean(),
        }),
        item.extend({ supportCount: z.int().nonnegative() }),
      ]),
    )
    .max(PAGE_SIZE),
});
export type MemoryItem = z.infer<typeof memorySample>["items"][number];
export type MemoryRequest = z.infer<typeof memoryRequest>;
export const readMemory = defineRpc({
  name: "om.memory",
  input: memoryRequest,
  output: z.discriminatedUnion("kind", [
    memorySample.extend({ kind: z.literal("ready") }),
    z.object({ kind: z.literal("unavailable") }),
    z.object({ kind: z.literal("inapplicable") }),
  ]),
});
