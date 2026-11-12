import { z } from "zod";

/** Close codes (4xxx = application-defined). */
export const CLOSE_UNAUTHENTICATED = 4401;
export const CLOSE_INVALID_MESSAGE = 4400;

/** Client → server messages. Every incoming frame is parsed with this schema (Req 12). */
export const ClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ping"), id: z.string().max(64).optional() }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

/** Server → client messages. Later phases add transcript, suggestion and coverage messages. */
export type ServerMessage =
  { type: "pong"; id?: string } | { type: "error"; code: "INVALID_MESSAGE" };

export const MAX_MESSAGE_BYTES = 64 * 1024;
