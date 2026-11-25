/**
 * The realtime protocol lives in @ii/validation (spec 06 task 2.2) so the desktop app, the
 * browser and this server share one definition. Re-exported here for the server's imports.
 */
export {
  ClientMessage,
  ServerMessage,
  CLOSE_INVALID_MESSAGE,
  CLOSE_UNAUTHENTICATED,
  CLOSE_JOIN_REFUSED,
  CLOSE_REPLACED,
  CLOSE_TRY_AGAIN,
  MAX_MESSAGE_BYTES,
  MAX_MESSAGES_PER_SECOND,
} from "@ii/validation";
export type { ClientMessageType, ServerMessageType } from "@ii/validation";
