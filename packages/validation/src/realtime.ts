import { z } from "zod";
import {
  Channel,
  COPILOT_STATES,
  CoverageItem,
  CoverageTargetType,
  SessionStatus,
  SpeakerRole,
  SuggestionOrigin,
  SuggestionOut,
  SuggestionStatus,
} from "./live";

/**
 * The realtime protocol (spec 06 design "Realtime protocol"): every client and server message on
 * the one `/ws` path, with the `type` discriminator and size limits. Desktop, browser and server
 * share these definitions; `apps/realtime/src/protocol.ts` re-exports them.
 */

/** Close codes (4xxx = application-defined). */
export const CLOSE_INVALID_MESSAGE = 4400;
export const CLOSE_UNAUTHENTICATED = 4401;
export const CLOSE_JOIN_REFUSED = 4403;
export const CLOSE_REPLACED = 4409;
/** The server can't check the session right now (web app down): reconnect with backoff. */
export const CLOSE_TRY_AGAIN = 1013;

export const MAX_MESSAGE_BYTES = 64 * 1024;
/** Messages per second before `RATE_LIMITED` (the socket stays open). */
export const MAX_MESSAGES_PER_SECOND = 50;

const id = z.string().min(1).max(64);
const ms = z
  .int()
  .min(0)
  .max(24 * 60 * 60 * 1000);

export const ClientMessage = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("ping"), id: id.optional() }),
  z.strictObject({
    type: z.literal("session.join"),
    workspaceId: z.uuid(),
    sessionId: z.uuid(),
    lastServerSeq: z.int().min(0).default(0),
  }),
  z.strictObject({ type: z.literal("dashboard.subscribe"), workspaceId: z.uuid() }),
  z.strictObject({
    type: z.literal("segment.final"),
    seq: z.int().min(0).max(1_000_000),
    channel: Channel.exclude(["synthetic"]),
    /** Provider label, a channel name, or "pending" until in-person labelling answers (D29). */
    speaker: z.string().min(1).max(32),
    startMs: ms,
    endMs: ms,
    text: z.string().min(1).max(4_000),
    confidence: z.number().min(0).max(1).optional(),
    /** How long the channel had been silent when the final was sent; 0 if speech resumed (D8). */
    silenceMs: z.int().min(0).max(600_000),
  }),
  z.strictObject({
    type: z.literal("transcript.edit"),
    segmentId: z.uuid(),
    text: z.string().min(1).max(4_000),
  }),
  /** Who said one line (in person without speaker labels: the interviewer corrects it). */
  z.strictObject({
    type: z.literal("segment.speaker"),
    segmentId: z.uuid(),
    role: SpeakerRole,
  }),
  z.strictObject({
    type: z.literal("speaker.assign"),
    speaker: z.string().min(1).max(32),
    role: SpeakerRole,
  }),
  z.strictObject({
    type: z.literal("capture.state"),
    state: z.enum(["recording", "paused", "transcript_only", "offline"]),
    atMs: ms,
  }),
  z.strictObject({
    type: z.literal("suggestion.action"),
    actionId: z.uuid(),
    suggestionId: z.uuid(),
    action: z.enum(["asked", "dismissed", "pinned"]),
  }),
  z.strictObject({
    type: z.literal("note.add"),
    noteId: z.uuid(),
    kind: z.enum(["note", "flag"]),
    atMs: ms,
    text: z.string().min(1).max(1_000).optional(),
  }),
  z.strictObject({
    type: z.literal("coverage.set"),
    targetType: CoverageTargetType,
    targetId: z.string().min(1).max(64),
    state: z.enum(["covered", "not_covered", "auto"]),
  }),
  z.strictObject({
    type: z.literal("term.explain"),
    requestId: id,
    term: z.string().min(1).max(60),
  }),
  z.strictObject({
    type: z.literal("practice.text_turn"),
    turnId: z.uuid(),
    text: z.string().min(1).max(1_000),
  }),
  z.strictObject({ type: z.literal("practice.playback_done"), turnSeq: z.int().min(0) }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;
export type ClientMessageType = ClientMessage["type"];

const serverSeq = z.int().min(0);

export const ServerMessage = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("pong"), id: id.optional() }),
  z.strictObject({
    type: z.literal("error"),
    code: z.enum(["INVALID_MESSAGE", "NOT_JOINED", "RATE_LIMITED"]),
  }),
  z.strictObject({
    type: z.literal("session.joined"),
    serverSeq,
    copilot: z.enum(["live", "fallback_only", "ai_off"]),
    coverage: z.array(CoverageItem).max(200),
    suggestions: z.array(SuggestionOut).max(50),
    speakers: z.array(z.strictObject({ speaker: z.string().max(32), role: SpeakerRole })).max(20),
  }),
  z.strictObject({ type: z.literal("segment.ack"), seq: z.int().min(0), segmentId: z.uuid() }),
  z.strictObject({
    type: z.literal("transcript.updated"),
    serverSeq,
    segmentId: z.uuid(),
    text: z.string().max(4_000).optional(),
    speaker: z.string().max(32).optional(),
    /** Present for segments the client didn't send (practice candidate answers, replays). */
    channel: Channel.optional(),
    startMs: ms.optional(),
    endMs: ms.optional(),
  }),
  z.strictObject({
    type: z.literal("coverage.update"),
    serverSeq,
    turnSeq: z.int().min(0),
    items: z.array(CoverageItem).max(200),
  }),
  z.strictObject({
    type: z.literal("suggestions.update"),
    serverSeq,
    turnSeq: z.int().min(0),
    items: z.array(SuggestionOut).min(1).max(5),
    origin: SuggestionOrigin,
  }),
  z.strictObject({
    type: z.literal("suggestions.append"),
    serverSeq,
    turnSeq: z.int().min(0),
    items: z.array(SuggestionOut).min(1).max(5),
  }),
  z.strictObject({
    type: z.literal("suggestion.state"),
    serverSeq,
    suggestionId: z.uuid(),
    status: SuggestionStatus,
  }),
  z.strictObject({
    type: z.literal("term.explanation"),
    requestId: id,
    text: z.string().max(160).nullable(),
  }),
  z.strictObject({
    type: z.literal("copilot.status"),
    state: z.enum(COPILOT_STATES),
    message: z.string().max(120),
  }),
  z.strictObject({
    type: z.literal("practice.candidate_text"),
    serverSeq,
    turnSeq: z.int().min(0),
    text: z.string().max(4_000),
    scripted: z.boolean(),
  }),
  z.strictObject({
    type: z.literal("practice.audio"),
    turnSeq: z.int().min(0),
    part: z.int().min(0),
    data: z.string().max(65_536), // base64 of ≤ 48 KiB of PCM, or of one coded part
    /** "adpcm16": 16 kHz IMA ADPCM (`@ii/shared/voice-codec`); absent: 24 kHz PCM. */
    codec: z.literal("adpcm16").optional(),
  }),
  z.strictObject({
    type: z.literal("practice.audio_end"),
    turnSeq: z.int().min(0),
    durationMs: ms,
  }),
  z.strictObject({
    type: z.literal("session.status"),
    sessionId: z.uuid(),
    interviewId: z.uuid().optional(),
    status: SessionStatus,
    failureCode: z.string().max(40).optional(),
  }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
export type ServerMessageType = ServerMessage["type"];
