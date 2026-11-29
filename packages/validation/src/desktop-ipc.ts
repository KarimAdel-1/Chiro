import { z } from "zod";
import { ConsentBody } from "./api/sessions";
import { ClientMessage, ServerMessage } from "./realtime";

/**
 * The desktop app's IPC surface (spec 06 design "IPC surface"). Main and preload both validate
 * every message with these schemas; anything unknown or malformed is refused. The renderer never
 * receives the desktop token, client secrets, the session key or signed URLs.
 */

const uuid = z.uuid();

/** renderer → main (invoke). Each channel has a request schema. */
export const IPC_INVOKE = {
  "auth:signIn": z.strictObject({}),
  "auth:signOut": z.strictObject({}),
  "auth:state": z.strictObject({}),
  /** The workspace the app lists interviews from (a user can belong to several). */
  "workspace:select": z.strictObject({ workspaceId: uuid }),
  "interviews:list": z.strictObject({ range: z.enum(["today", "week"]) }),
  "interviews:briefing": z.strictObject({ interviewId: uuid }),
  /** An "Open in Kiviro" link waiting to be opened (taken once). */
  "open:take": z.strictObject({}),
  "consent:submit": z.strictObject({ interviewId: uuid, consent: ConsentBody }),
  "capture:check": z.strictObject({
    mode: z.enum(["video_call", "in_person"]),
    micDeviceId: z.string().max(256).optional(),
  }),
  "capture:start": z.strictObject({
    interviewId: uuid,
    consentId: uuid,
    mode: z.enum(["video_call", "in_person"]),
    screenShareWarningAcknowledged: z.boolean().nullable(),
  }),
  /** Stops the audio check (nothing was recorded, stored or sent). */
  "capture:stopCheck": z.strictObject({}),
  /** In person: who is speaking now, until speaker labels exist (D29). */
  /** "auto": back to the AI's labels (ADR-031). */
  "capture:speaker": z.strictObject({ speaker: z.enum(["interviewer", "candidate", "auto"]) }),
  "capture:pause": z.strictObject({}),
  /** After a device failure: reopen the devices (Req 12.7). */
  "capture:restart": z.strictObject({}),
  "capture:resume": z.strictObject({}),
  "capture:end": z.strictObject({}),
  "window:setCompact": z.strictObject({ compact: z.boolean() }),
  "window:setOnTop": z.strictObject({ onTop: z.boolean() }),
  /**
   * Screen-share self-check (Req 10): turns content protection on for a moment, looks at the
   * app's own window through the OS capture API, and turns it off again until the live window.
   */
  "capture:protectionCheck": z.strictObject({}),
  /** Opens the interview in the web dashboard in the system browser (End & sync). */
  "window:openDashboard": z.strictObject({ interviewId: uuid }),
  /** Live actions forwarded to the realtime socket by main (a subset of client messages). */
  "copilot:send": z.strictObject({
    message: ClientMessage.refine((m) =>
      [
        "suggestion.action",
        "note.add",
        "coverage.set",
        "transcript.edit",
        "segment.speaker",
        "speaker.assign",
        "term.explain",
      ].includes(m.type),
    ),
  }),
  "settings:devices": z.strictObject({}),
  "settings:get": z.strictObject({}),
  /** Device choices remembered per computer (Req 9.2); IDs only, never audio. */
  "settings:set": z.strictObject({
    micDeviceId: z.string().max(256).nullable().optional(),
    systemDeviceId: z.string().max(256).nullable().optional(),
  }),
} as const;
export type IpcInvokeChannel = keyof typeof IPC_INVOKE;

/** Main → renderer: the signed-in state, with no token in it. */
export const AuthStateView = z.discriminatedUnion("signedIn", [
  z.strictObject({
    signedIn: z.literal(false),
    reason: z.enum(["signed_out", "revoked"]).optional(),
  }),
  z.strictObject({
    signedIn: z.literal(true),
    user: z.strictObject({ name: z.string(), email: z.string() }),
    workspaces: z.array(
      z.strictObject({ workspaceId: uuid, name: z.string(), slug: z.string(), role: z.string() }),
    ),
    workspaceId: uuid.nullable(),
  }),
]);
export type AuthStateView = z.infer<typeof AuthStateView>;

export function isIpcInvokeChannel(c: unknown): c is IpcInvokeChannel {
  return typeof c === "string" && Object.hasOwn(IPC_INVOKE, c);
}

/** main → renderer events. */
export const IPC_EVENTS = {
  "event:auth": AuthStateView,
  /** An "Open in Kiviro" link arrived: the renderer takes it with `open:take`. */
  "event:open": z.strictObject({}),
  "event:live": ServerMessage,
  "event:capture": z.strictObject({
    state: z.enum([
      "idle",
      "checking",
      "recording",
      "paused",
      "transcript_only",
      "offline",
      "ended",
    ]),
    levels: z
      .strictObject({ mic: z.number().min(0).max(1), system: z.number().min(0).max(1) })
      .optional(),
    warning: z
      .enum([
        "use_headphones",
        "protection_unavailable",
        "access_lost",
        "max_duration",
        "long_silence",
        "low_disk",
      ])
      .optional(),
    elapsedMs: z.int().min(0).optional(),
    /** Audio check: which channels have passed (Req 9.2). */
    checks: z.strictObject({ mic: z.boolean(), system: z.boolean().optional() }).optional(),
    /** Transcription per channel (Req 7.9): recording continues while it's unavailable. */
    stt: z.enum(["connected", "reconnecting", "unavailable"]).optional(),
    sessionId: uuid.optional(),
    /** The capture window couldn't open a channel (Req 9.2: say what to do). */
    failure: z.enum(["mic_denied", "mic_missing", "system_unavailable", "audio_failed"]).optional(),
  }),
  /** The app's own transcript pieces (the server doesn't echo them back). */
  "event:transcript": z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("final"),
      seq: z.int().min(0),
      channel: z.enum(["mic", "system"]),
      speaker: z.string().max(32),
      startMs: z.int().min(0),
      endMs: z.int().min(0),
      text: z.string().max(4_000),
    }),
    z.strictObject({
      kind: z.literal("partial"),
      channel: z.enum(["mic", "system"]),
      text: z.string().max(4_000),
    }),
  ]),
  "event:upload": z.strictObject({
    sessionId: uuid,
    uploaded: z.int().min(0),
    total: z.int().min(0),
    state: z.enum(["uploading", "complete", "failed", "waiting"]),
  }),
} as const;
export type IpcEventChannel = keyof typeof IPC_EVENTS;

/**
 * The hidden capture window (design "Capture path"): main sends it commands; it sends back levels
 * and, only while a session runs, 24 kHz PCM16 frames. Main checks the sender and every message.
 */
export const CaptureCommand = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("start"),
    mode: z.enum(["video_call", "in_person"]),
    micDeviceId: z.string().max(256).nullable(),
    /** false during the audio check: levels only, no audio leaves the capture window. */
    stream: z.boolean(),
    /** Record each channel locally (MediaRecorder, 10 s chunks); false with recording off. */
    record: z.boolean(),
    /** Development tests only: a WAV played into the system channel instead of the loopback. */
    fakeSystemAudio: z.instanceof(Uint8Array).optional(),
  }),
  z.strictObject({ type: z.literal("stop") }),
  z.strictObject({ type: z.literal("pause"), paused: z.boolean() }),
  /** Reopen the devices after a failure; the recorders keep running (task 24.3). */
  z.strictObject({ type: z.literal("restart") }),
]);
export type CaptureCommand = z.infer<typeof CaptureCommand>;

export const CaptureChannel = z.enum(["mic", "system"]);
export const CaptureLevel = z.strictObject({
  channel: CaptureChannel,
  db: z.number().min(-200).max(10),
  ms: z.number().min(1).max(1_000),
});
/** At most 200 ms of 24 kHz PCM16 per message. */
export const CapturePcm = z.strictObject({
  channel: CaptureChannel,
  pcm: z.instanceof(Uint8Array).refine((b) => b.byteLength <= 9_600 && b.byteLength % 2 === 0),
});
/** One recorder timeslice (Opus/WebM, ~10 s); at most 4 MiB (D5). */
export const CaptureChunk = z.strictObject({
  channel: CaptureChannel,
  data: z.instanceof(Uint8Array).refine((b) => b.byteLength > 0 && b.byteLength <= 4 * 1024 * 1024),
  durationMs: z.number().min(0).max(60_000),
});
export const CaptureFailure = z.strictObject({
  code: z.enum(["mic_denied", "mic_missing", "system_unavailable", "audio_failed"]),
});
