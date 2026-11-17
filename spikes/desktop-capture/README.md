# Capture and latency spike (spec 06 task 1)

Throwaway code. Its own pnpm root (`pnpm-workspace.yaml` here), outside the main workspace; nothing in `apps/` or `packages/` imports it. Results go to `out/` (git-ignored).

```sh
pnpm --dir spikes/desktop-capture install
node spikes/desktop-capture/node_modules/electron/install.js   # if the Electron binary is missing
pnpm --dir spikes/desktop-capture start                          # control window: 1.1 capture, 1.2 protection
pnpm --dir spikes/desktop-capture start -- --auto --label=headphones   # runs both, writes out/results-<label>.json
pnpm --dir spikes/desktop-capture fixtures -- --live            # PAID: natural-voice fixtures (OpenAI TTS)
pnpm --dir spikes/desktop-capture fixtures:offline              # free: robotic Windows voices
pnpm --dir spikes/desktop-capture latency -- --live             # PAID: STT, model calls, echo, speaker labels
node spikes/desktop-capture/probe.mjs --live    # PAID: model settings vs latency
node spikes/desktop-capture/probe2.mjs --live   # PAID: fixed cost per call, priority tier
node spikes/desktop-capture/probe3.mjs --live   # PAID: streamed suggestions, each checked as it completes
node spikes/desktop-capture/probe4.mjs --live   # PAID: in-person speaker labels per piece
```

`run-electron.mjs` clears `ELECTRON_RUN_AS_NODE` (the IDE's integrated terminal sets it, which turns Electron into plain Node).

The "generic call window" is a separate process (PowerShell `SoundPlayer`) that plays the candidate's voice through the default output, as Zoom or Teams would. Chromium's echo canceller has no reference for audio another process plays.

## Results (17 Nov 2026, Windows 11 26H2 build 26300, Electron 45.2.3 / Chromium 156)

Fixtures: a fictional six-turn interview spoken by OpenAI TTS (`gpt-4o-mini-tts`, voices `cedar` and `marin`), 24 kHz PCM16 mono.

**1.1 Capture.** WASAPI loopback (`setDisplayMediaRequestHandler` → `audio: "loopback"`) and the microphone run as two channels. Each has a 24 kHz PCM16 tap (what STT gets) and a MediaRecorder with 10 s timeslices (Opus/WebM, ~30 KB per 10 s at 32 kbit/s). Request the loopback with `echoCancellation`, `noiseSuppression` and `autoGainControl` all `false`; Chromium turns them on by default.

| Run                             | Mic level while the candidate speaks vs quiet | Envelope correlation, system ↔ mic |
| ------------------------------- | --------------------------------------------- | ---------------------------------- |
| Speakers, echo cancellation on  | +10.0 dB (TTS run: +7.5 dB)                   | 0.50 (0.59)                        |
| Speakers, echo cancellation off | +10.6 dB                                      | 0.53                               |
| Headphones                      | owner's run (pending)                         |                                    |

On speakers, batch transcription of the mic channel recovered **98 %** of the candidate's words: without a fix, the candidate would also be transcribed as the interviewer.

**1.2 Content protection.** A magenta window, captured through `desktopCapturer` (Windows Graphics Capture): 100 % magenta pixels without protection, 0 % with `setContentProtection(true)`. A self-check can therefore detect whether our own capture still sees the live window; it can't detect a phone camera or a capture tool that bypasses the OS exclusion.

**1.3 API shapes.** Written into `.kiro/steering/ai-sdk.md`. A client secret opened a second session: it isn't single-use.

**1.4 Latency** (end of speech → …; 3 turn ends per setup; hop on this PC < 1 ms, the deployed hop adds the network RTT)

| STT setup                                | Answers split at pauses            | End of speech → final text p50 / p90 |
| ---------------------------------------- | ---------------------------------- | ------------------------------------ |
| `gpt-live-transcribe`, client VAD 500 ms | yes (5 pieces in 3 answers)        | 1,052 / 1,283 ms                     |
| `gpt-live-transcribe`, client VAD 800 ms | no                                 | 1,544 / 1,623 ms                     |
| `gpt-transcribe`, server VAD 500 ms      | yes (2), no text until each commit | 1,488 / 1,579 ms                     |

Pauses inside answers: p50 460 ms, p90 640 ms, max 660 ms. Partial text keeps streaming while the person speaks (`gpt-live-transcribe` only).

| Model call (from T0)                                                                                 | Measured                                 |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Suggest, `gpt-6-luna`, default reasoning (345–495 reasoning tokens)                                  | 6.8–13.9 s                               |
| Suggest, `gpt-6-luna`, `reasoning: none`                                                             | 2.7–2.9 s                                |
| Suggest, `gpt-4.1-mini`                                                                              | 1.8–2.0 s                                |
| Classifier, `gpt-5-nano` `low` (configured today)                                                    | 14.5–24.6 s                              |
| Classifier, `gpt-5-nano` `minimal` / `gpt-5.4-nano` `none` / `gpt-6-luna` `none` / `gpt-4.1-mini`    | 1.7–3.1 s                                |
| One-word answer (fixed cost per call): default / priority tier                                       | 1.1–1.4 s / 0.9–1.2 s                    |
| **Streamed suggestions, each question checked as it completes, priority tier** (`gpt-6-luna` `none`) | **first 1.9–2.1 s, all three 2.9–3.1 s** |
| Same, default tier                                                                                   | first 2.7–3.2 s, all three 4.2–5.0 s     |

With T0 = speech end + 1.05 s (p50) / 1.28 s (p90): first checked suggestion ≈ 3.2–3.5 s after the candidate stops, all three ≈ 4.3 s.

**1.5 Speaker labels.** Realtime transcription has none. File transcription (`gpt-4o-transcribe-diarize`, deprecated, shutdown 26 Feb 2027): the whole synthetic room 18/18 segments right (19.4 s for 59 s of audio); per piece with two reference clips 6/6 right, 2.6–3.3 s each. The real two-person room is the owner's recording (pending).

**Spend:** about $0.05 in total (STT ~3.4 min, TTS 44 s, ~90 small model calls, ~2 min of file transcription), estimated from usage and the price table.
