import { randomUUID } from "node:crypto";
import type { CaptureCommand } from "@ii/validation/desktop-ipc";
import { beforeEach, describe, expect, it } from "vitest";
import { ApiError, type ApiClient } from "../src/main/api";
import {
  CaptureController,
  type RealtimeLike,
  type SttLike,
} from "../src/main/capture/capture-controller";
import type { Piece } from "../src/main/capture/stt";

/**
 * Spec 06 task 23.5 with a fake capture window, API, transcription and realtime socket:
 * nothing opens before consent; a refused start opens nothing; the check sends no audio;
 * audio goes only to the transcription connection, and only text reaches our servers.
 */

const WS = randomUUID();
const INTERVIEW = randomUUID();
const SESSION = randomUUID();

function pcm(db: number, ms = 100): Uint8Array {
  const n = (24_000 * ms) / 1000;
  const amp = db > -100 ? Math.round(0x7fff * 10 ** (db / 20)) : 0;
  const a = new Int16Array(n).fill(amp);
  return new Uint8Array(a.buffer);
}

function setup(opts: { refuseStart?: boolean; recordingOff?: boolean } = {}) {
  const posts: { path: string; body: unknown }[] = [];
  const windowCmds: CaptureCommand[] = [];
  const events: { channel: string; data: unknown }[] = [];
  const stts: (SttLike & {
    appended: number;
    commits: number;
    stopped: boolean;
    final(p: Piece): void;
  })[] = [];
  const sent: unknown[] = [];
  const stores: {
    meta: { channels: string[] };
    chunks: { channel: string; bytes: number }[];
    record: Record<string, unknown> | null;
  }[] = [];
  const uploads: unknown[] = [];
  let realtimeOpened = 0;
  let realtimeClosed = 0;
  const api: ApiClient = {
    get: async () => ({}) as never,
    post: async <T>(path: string, body: unknown) => {
      posts.push({ path, body });
      if (path.endsWith("/sessions")) {
        if (opts.refuseStart)
          throw new ApiError(409, "CONSENT_REQUIRED", "Confirm the candidate was told first.");
        return {
          session: { id: SESSION, recordingEnabled: !opts.recordingOff, sessionMaxMinutes: 120 },
        } as T;
      }
      if (path.endsWith("/stt-token"))
        return {
          token: "ek_fake",
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          mode: "fake",
        } as T;
      if (path.endsWith("/consents"))
        return { consent: { id: randomUUID(), outcome: "confirmed" } } as T;
      return {} as T;
    },
  };
  const ctl = new CaptureController({
    api,
    workspaceId: async () => WS,
    window: {
      // The fake capture window acknowledges "stop" at once, like the real one after its
      // recorders flush.
      send: (c) => {
        windowCmds.push(c);
        if (c.type === "stop") queueMicrotask(() => ctl.onStopped());
      },
    },
    emit: (channel, data) => events.push({ channel, data }),
    realtime: (): RealtimeLike => {
      realtimeOpened++;
      return {
        connect: async () => undefined,
        sendSegment: (f) => sent.push(f),
        send: (m) => sent.push(m),
        close: () => void realtimeClosed++,
      };
    },
    stt: ({ onFinal }) => {
      const s = {
        appended: 0,
        commits: 0,
        stopped: false,
        start: async () => undefined,
        appendPcm() {
          s.appended++;
        },
        commit() {
          s.commits++;
        },
        stop() {
          s.stopped = true;
        },
        final: onFinal,
      };
      stts.push(s);
      return s;
    },
    micDeviceId: async () => null,
    freeBytes: async () => 50 * 1024 ** 3,
    recording: {
      create: async (meta) => {
        const store = {
          meta,
          chunks: [] as { channel: string; bytes: number }[],
          record: null as Record<string, unknown> | null,
          addChunk: async (channel: string, data: Uint8Array) => {
            store.chunks.push({ channel, bytes: data.byteLength });
          },
          flush: async () => undefined,
          saveRecord: async (r: object) => {
            store.record = r as Record<string, unknown>;
          },
        };
        stores.push(store);
        return store;
      },
      upload: (st) => uploads.push(st),
    },
    accessLostGraceMs: 50,
    version: "0.1.0",
    device: { os: "win32", arch: "x64" },
  });
  return {
    ctl,
    posts,
    windowCmds,
    events,
    stts,
    sent,
    stores,
    uploads,
    opened: () => realtimeOpened,
    closed: () => realtimeClosed,
  };
}

describe("audio check (Req 9)", () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => {
    t = setup();
  });

  it("asks the capture window for levels only, and opens nothing", async () => {
    await t.ctl.check("video_call", undefined);
    expect(t.windowCmds).toEqual([
      { type: "start", mode: "video_call", micDeviceId: null, stream: false, record: false },
    ]);
    // Even if a frame arrived during the check, it goes nowhere.
    t.ctl.onPcm("mic", pcm(-20));
    expect(t.posts).toEqual([]);
    expect(t.stts).toEqual([]);
    expect(t.opened()).toBe(0);
  });

  it("passes each channel after 2 s of sound and reports it", async () => {
    await t.ctl.check("video_call", undefined);
    for (let i = 0; i < 20; i++) t.ctl.onLevel("mic", -30, 100);
    let last = t.events.filter((e) => e.channel === "event:capture").at(-1)!.data as {
      checks: { mic: boolean; system: boolean };
    };
    expect(last.checks).toEqual({ mic: true, system: false });
    for (let i = 0; i < 20; i++) {
      t.ctl.onLevel("system", -30, 100);
      t.ctl.onLevel("mic", -30, 100);
    }
    last = t.events.filter((e) => e.channel === "event:capture").at(-1)!.data as typeof last;
    expect(last.checks).toEqual({ mic: true, system: true });
  });

  it("warns about low disk space", async () => {
    const low = setup();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- swap one dependency
    (low.ctl as any).deps.freeBytes = async () => 1024;
    await low.ctl.check("video_call", undefined);
    expect(low.events.at(-1)!.data).toMatchObject({ warning: "low_disk" });
  });
});

describe("start (Req 5.5, 6, 7)", () => {
  it("opens no transcription, socket or stream when the server refuses the consent", async () => {
    const t = setup({ refuseStart: true });
    await expect(
      t.ctl.start({
        interviewId: INTERVIEW,
        consentId: randomUUID(),
        mode: "video_call",
        screenShareWarningAcknowledged: null,
      }),
    ).rejects.toMatchObject({ code: "CONSENT_REQUIRED" });
    expect(t.stts).toEqual([]);
    expect(t.opened()).toBe(0);
    expect(t.posts.some((p) => p.path.endsWith("/stt-token"))).toBe(false);
    expect(t.windowCmds.some((c) => c.type === "start" && c.stream)).toBe(false);
    expect(t.ctl.isLive).toBe(false);
  });

  it("streams audio to transcription only, and sends text segments with one sequence", async () => {
    const t = setup();
    const consentId = randomUUID();
    expect(
      await t.ctl.start({
        interviewId: INTERVIEW,
        consentId,
        mode: "video_call",
        screenShareWarningAcknowledged: null,
      }),
    ).toEqual({ sessionId: SESSION });
    expect(t.posts[0]).toMatchObject({
      path: `/workspaces/${WS}/interviews/${INTERVIEW}/sessions`,
      body: { consentId, captureMode: "video_call", appVersion: "0.1.0" },
    });
    expect(t.stts).toHaveLength(2);
    expect(t.windowCmds.at(-1)).toMatchObject({ type: "start", stream: true });

    // 1 s of speech then 600 ms of quiet on the system channel → one commit.
    const [system, mic] = t.stts as [(typeof t.stts)[0], (typeof t.stts)[0]];
    for (let i = 0; i < 10; i++) t.ctl.onPcm("system", pcm(-20));
    for (let i = 0; i < 6; i++) t.ctl.onPcm("system", pcm(-80));
    expect(system.appended).toBe(16);
    expect(system.commits).toBe(1);
    expect(mic.appended).toBe(0);

    system.final({ startMs: 0, endMs: 1000, text: "I led the checkout team for two years" });
    // The same words on the microphone at the same time are echo (D28).
    mic.final({ startMs: 100, endMs: 1100, text: "led the checkout team for two years" });
    mic.final({ startMs: 2000, endMs: 3000, text: "How big was the team?" });
    expect(t.sent).toMatchObject([
      { type: "segment.final", seq: 1, channel: "system", speaker: "system" },
      {
        type: "segment.final",
        seq: 2,
        channel: "mic",
        speaker: "interviewer",
        text: "How big was the team?",
      },
    ]);

    // Our servers get text and IDs only: no audio in any API body or socket message.
    const wire = JSON.stringify([t.posts, t.sent]);
    expect(wire).not.toMatch(/"(pcm|audio)"/);
    expect([...t.posts.map((p) => p.body), ...t.sent].some((x) => x instanceof Uint8Array)).toBe(
      false,
    );

    expect(await t.ctl.end()).toMatchObject({ sessionId: SESSION });
    expect(t.posts.at(-1)!.path).toBe(`/workspaces/${WS}/sessions/${SESSION}/end`);
    expect(t.stts.every((s) => s.stopped)).toBe(true);
    expect(t.closed()).toBe(1);
    expect(t.windowCmds.at(-1)).toEqual({ type: "stop" });
  });

  it("End commits a piece cut off mid-sentence before closing transcription (Req 14.6)", async () => {
    const t = setup();
    await t.ctl.start({
      interviewId: INTERVIEW,
      consentId: randomUUID(),
      mode: "video_call",
      screenShareWarningAcknowledged: null,
    });
    const [system] = t.stts as [(typeof t.stts)[0]];
    for (let i = 0; i < 10; i++) t.ctl.onPcm("system", pcm(-20)); // still talking at End
    expect(system.commits).toBe(0);
    await t.ctl.end();
    expect(system.commits).toBe(1);
    expect(system.stopped).toBe(true);
  });

  it("in person, labels new pieces with the speaker the interviewer picked", async () => {
    const t = setup();
    await t.ctl.start({
      interviewId: INTERVIEW,
      consentId: randomUUID(),
      mode: "in_person",
      screenShareWarningAcknowledged: null,
    });
    t.stts[0]!.final({ startMs: 0, endMs: 900, text: "Hello, thanks for coming in." });
    t.ctl.setSpeaker("candidate");
    t.stts[0]!.final({ startMs: 1000, endMs: 3000, text: "Thanks, glad to be here today." });
    t.ctl.setSpeaker("interviewer");
    t.stts[0]!.final({ startMs: 3500, endMs: 4500, text: "Let's start with your last role." });
    expect(t.sent.map((m) => (m as { speaker: string }).speaker)).toEqual([
      "pending",
      "candidate",
      "interviewer",
    ]);
  });

  it("in person, captures the microphone only and leaves speakers pending (D29)", async () => {
    const t = setup();
    await t.ctl.start({
      interviewId: INTERVIEW,
      consentId: randomUUID(),
      mode: "in_person",
      screenShareWarningAcknowledged: null,
    });
    expect(t.stts).toHaveLength(1);
    t.ctl.onPcm("system", pcm(-20));
    t.stts[0]!.final({ startMs: 0, endMs: 900, text: "Hello, thanks for coming in." });
    expect(t.sent).toMatchObject([{ channel: "mic", speaker: "pending" }]);
  });
});

describe("recording, pause, lost access and End (task 24)", () => {
  const start = (t: ReturnType<typeof setup>, mode: "video_call" | "in_person" = "in_person") =>
    t.ctl.start({
      interviewId: INTERVIEW,
      consentId: randomUUID(),
      mode,
      screenShareWarningAcknowledged: null,
    });
  const chunk = new Uint8Array(1000).fill(1);

  it("stores chunks, saves one record at End and starts the upload", async () => {
    const t = setup();
    await start(t, "video_call");
    expect(t.windowCmds.at(-1)).toMatchObject({ type: "start", stream: true, record: true });
    t.ctl.onChunk("mic", chunk, 10_000);
    t.ctl.onChunk("system", chunk, 10_000);
    t.ctl.send({ type: "note.add", noteId: randomUUID(), kind: "flag", atMs: 1000 });
    t.ctl.send({ type: "note.add", noteId: randomUUID(), kind: "note", atMs: 2000, text: "x" });
    await t.ctl.end();
    const store = t.stores[0]!;
    expect(store.meta.channels).toEqual(["system", "mic"]);
    expect(store.chunks).toEqual([
      { channel: "mic", bytes: 1000 },
      { channel: "system", bytes: 1000 },
    ]);
    expect(store.record).toMatchObject({
      captureMode: "video_call",
      flags: 1,
      notes: 1,
      pauses: [],
    });
    expect(JSON.stringify(store.record)).not.toMatch(/"(text|audio|transcript)"/);
    expect(t.uploads).toEqual([store]);
    expect(t.posts.some((p) => p.path.endsWith("/events"))).toBe(true);
  });

  it("keeps the recorders' last chunks that arrive while End stops the capture window", async () => {
    const t = setup();
    await start(t);
    // The real window flushes each recorder's final timeslice before it says "stopped".
    const send = t.windowCmds.push.bind(t.windowCmds);
    t.windowCmds.push = (...c) => {
      if (c[0]?.type === "stop") t.ctl.onChunk("mic", chunk, 4_000);
      return send(...c);
    };
    await t.ctl.end();
    expect(t.stores[0]!.chunks).toEqual([{ channel: "mic", bytes: 1000 }]);
  });

  it("with recording off, writes no audio and still keeps the record", async () => {
    const t = setup({ recordingOff: true });
    await start(t);
    expect(t.windowCmds.at(-1)).toMatchObject({ record: false });
    expect(t.events.at(-1)!.data).toMatchObject({ state: "transcript_only" });
    t.ctl.onChunk("mic", chunk, 10_000);
    await t.ctl.end();
    expect(t.stores[0]!.meta.channels).toEqual([]);
    expect(t.stores[0]!.chunks).toEqual([]);
    expect(t.stores[0]!.record).not.toBeNull();
  });

  it("records and sends nothing while paused, and the record shows the gap", async () => {
    let clock = 1_000_000;
    const t = setup();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- swap the clock
    (t.ctl as any).deps.now = () => clock;
    await start(t);
    clock += 5_000;
    t.ctl.pause();
    expect(t.windowCmds.at(-1)).toEqual({ type: "pause", paused: true });
    expect(t.events.at(-1)!.data).toMatchObject({ state: "paused" });
    t.ctl.onChunk("mic", chunk, 10_000);
    clock += 7_000;
    t.ctl.resume();
    t.ctl.onChunk("mic", chunk, 10_000);
    clock += 3_000;
    await t.ctl.end();
    expect(t.stores[0]!.chunks).toHaveLength(1);
    expect(t.stores[0]!.record).toMatchObject({
      durationMs: 15_000,
      pauses: [{ fromMs: 5_000, toMs: 12_000 }],
    });
    expect(t.sent).toContainEqual({ type: "capture.state", state: "paused", atMs: 5_000 });
  });

  it("on lost access, stops live text at once and recording after the grace period (D24)", async () => {
    const t = setup();
    await start(t);
    t.ctl.loseAccess();
    expect(t.stts.every((s) => s.stopped)).toBe(true);
    expect(t.closed()).toBe(1);
    expect(t.events.at(-1)!.data).toMatchObject({ warning: "access_lost" });
    // Nothing more goes to the socket.
    t.ctl.send({ type: "note.add", noteId: randomUUID(), kind: "note", atMs: 1, text: "x" });
    expect(t.sent).toEqual([]);
    expect(t.ctl.isLive).toBe(true);
    await expect.poll(() => t.ctl.isLive, { timeout: 2_000 }).toBe(false);
    expect(t.stores[0]!.record).not.toBeNull();
    // The session wasn't ended through the API with a dead token.
    expect(t.posts.some((p) => p.path.endsWith("/end"))).toBe(false);
  });

  it("prompts after 5 minutes without speech, and End returns a summary (25.1, 25.2)", async () => {
    let clock = 2_000_000;
    const t = setup();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- swap the clock
    (t.ctl as any).deps.now = () => clock;
    await start(t);
    t.ctl.onLevel("mic", -30, 100);
    clock += 4 * 60_000;
    t.ctl.onLevel("mic", -80, 100);
    expect(t.events.some((e) => (e.data as { warning?: string }).warning === "long_silence")).toBe(
      false,
    );
    clock += 61_000;
    t.ctl.onLevel("mic", -80, 100);
    expect(t.events.at(-1)!.data).toMatchObject({ warning: "long_silence" });
    const r = await t.ctl.end();
    expect(r.summary).toMatchObject({ questionsAsked: 0, covered: 0, recording: true });
    expect(r.summary!.durationMs).toBe(5 * 60_000 + 1_000);
  });

  it("keeps a capture failure visible until the interviewer restarts capture (Req 12.7)", async () => {
    const t = setup();
    await start(t);
    t.ctl.onFailed("mic_missing");
    t.ctl.onLevel("mic", -80, 100);
    expect(t.events.at(-1)!.data).toMatchObject({ failure: "mic_missing" });
    expect(t.ctl.restart()).toEqual({ restarted: true });
    expect(t.windowCmds.at(-1)).toEqual({ type: "restart" });
    t.ctl.onLevel("mic", -30, 100);
    expect(t.events.at(-1)!.data).not.toHaveProperty("failure");
    await expect
      .poll(() => t.posts.some((p) => JSON.stringify(p.body).includes("capture_restarted")))
      .toBe(true);
  });
});
