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

function setup(opts: { refuseStart?: boolean } = {}) {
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
  let realtimeOpened = 0;
  let realtimeClosed = 0;
  const api: ApiClient = {
    get: async () => ({}) as never,
    post: async <T>(path: string, body: unknown) => {
      posts.push({ path, body });
      if (path.endsWith("/sessions")) {
        if (opts.refuseStart)
          throw new ApiError(409, "CONSENT_REQUIRED", "Confirm the candidate was told first.");
        return { session: { id: SESSION } } as T;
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
    window: { send: (c) => windowCmds.push(c) },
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
      { type: "start", mode: "video_call", micDeviceId: null, stream: false },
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

    expect(await t.ctl.end()).toEqual({ sessionId: SESSION });
    expect(t.posts.at(-1)!.path).toBe(`/workspaces/${WS}/sessions/${SESSION}/end`);
    expect(t.stts.every((s) => s.stopped)).toBe(true);
    expect(t.closed()).toBe(1);
    expect(t.windowCmds.at(-1)).toEqual({ type: "stop" });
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
