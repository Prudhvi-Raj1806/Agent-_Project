# Wake word: talk to Veda hands-free

Date: 2026-11-12 · Status: draft for review

## Goal

The owner can say "Hey Veda, …" anywhere near the PC and get a spoken answer, with
no Veda window open and without touching the keyboard. It works whenever the PC is on
and Veda's services are running (they already start at login via `veda.ps1 -NoWindow`).

Decisions the owner made on 2026-11-12:

- Listening runs in the background, not only while the window is open.
- It is fully hands-free: the request is spoken, run, and answered aloud.
- The wake phrase is recognised by transcribing speech locally and matching the text,
  not by a trained wake-word model.

## Non-goals

- Waking the PC from sleep or hibernate. This PC sleeps in Modern Standby, where
  Veda's processes are suspended; a custom phrase cannot be loaded into the hardware
  keyword spotter.
- A wake word on the phone.
- Interrupting Veda while it is speaking.
- Follow-up requests without the wake phrase.
- Recognising the owner's voice specifically. Anyone in the room, or a video playing
  aloud, can give a request (see section 5).
- Approving a tool call by voice.
- Languages other than English.

## Already built (reused, not re-done)

- Speaking through the PC's own speakers with no window: `speakOnPc`
  (`src/server/voice/pc-playback.ts`).
- The mini brain entry point `handleRequest` (`src/server/brain/index.ts`), which
  answers, runs a skill, or hands off to Hermes.
- The mission-following loop with injected dependencies: `runMissionToSettled`,
  `resumeMissionToSettled` (`src/lib/jarvis/mission-run.ts`) and the spoken summary
  `missionSpeech` (`src/lib/jarvis/mission-speech.ts`).
- The local-service pattern: Kokoro under `services/kokoro`, run with `uv`, started by
  `launcher/veda.ps1`, listed in `src/server/services/registry.ts`.
- The settings store (`src/server/settings/`) and the access guard
  (`src/server/access/guard.ts`).

## Architecture

Two new pieces. The listener only hears and transcribes. The Veda server decides and
acts. The listener never talks to the brain, Hermes or the speakers' reply path
directly.

```
microphone → listener service → POST /api/voice/heard → heard runner → brain / Hermes
                  ↑ GET /api/voice/wake-config              ↓
                                                       speakOnPc → speakers
```

### 1. Listener service (`services/listener/`)

A Python project run with `uv`, shaped like `services/kokoro`. Dependencies:
`faster-whisper` (which brings `ctranslate2` and `onnxruntime`), `sounddevice`,
`numpy`, `fastapi`, `uvicorn`. All four native packages publish Windows builds for
Python 3.12 (checked on PyPI, 2026-11-12).

Modules, each with one job:

- `audio.py`: opens the default microphone at 16 kHz mono and yields frames. Opening
  and closing the stream is how the microphone is held and released.
- `segmenter.py`: turns frames into speech segments using the Silero voice detector
  bundled with `faster-whisper`. A segment ends after 0.8 s of silence and is capped
  at 15 s.
- `transcriber.py`: transcribes one segment with Whisper `base.en`, 8-bit, on the
  CPU. The model (about 150 MB) downloads once on first run; after that nothing is
  fetched.
- `wake.py`: the detector interface and its first implementation.
  `WakeDetector.check(transcript) -> WakeMatch | None`, where `WakeMatch` carries the
  request text that followed the phrase (possibly empty).
  `TranscriptWakeDetector` is a pure function of the transcript and the accepted
  phrases. A trained-model detector can replace it later without touching the rest.
- `client.py`: the two calls to the Veda server (config and heard).
- `tones.py`: a short generated chime and an error tone. No audio files.
- `server.py`: the loop that ties these together, plus a small local HTTP API.

**Wake rule.** The transcript is lower-cased and stripped of punctuation. It matches
when it starts with a greeting word (`hey`, `hi`, `ok`, `okay`, `hello`) followed by
the assistant's name or an accepted spelling. The name comes from the name setting,
so renaming the assistant changes the phrase. The bare name without a greeting does
not match; that keeps ordinary conversation about Veda from triggering it.

**Request capture.**

- "Hey Veda, what's the weather" in one segment: the text after the phrase is the
  request.
- "Hey Veda" alone: play the chime, then the next segment within 8 s is the request.
  If none comes, do nothing.

**While a request is in flight** the listener stops reading the microphone until the
server's response returns, which is after Veda has finished speaking. This is what
stops Veda hearing its own reply. Replies triggered elsewhere (for example from the
phone with `voice.replyDevice: "pc"`) may be transcribed, will not match the wake
rule, and are discarded.

**Local HTTP API** on `127.0.0.1:8881`:

- `GET /health` → `{ state, model, wakeHits, lastError }`, where `state` is one of
  `loading`, `listening`, `muted`, `off`, `busy`, `no-mic`.

**Configuration.** The listener polls `GET /api/voice/wake-config` every 2 s and
obeys it: `{ enabled, muted, phrases }`. When `enabled` is false or `muted` is true
the microphone stream is closed. If the Veda server cannot be reached, the listener
closes the microphone and keeps polling; it never listens without a reachable server.

### 2. Server side (`src/server/voice/`, `src/app/api/voice/`)

- `heard.ts`: `handleHeard(text, deps)`, the headless version of what the window does
  today. Dependencies are injected (brain, create/get mission, speak, emit, clock,
  sleep) so it is testable without a model, Hermes or speakers.
  1. Ask the brain.
  2. `reply` or `unclear`: speak the text.
  3. `handoff`: speak the hand-off line, follow the mission with
     `resumeMissionToSettled`, speak `missionSpeech(mission)`.
  4. Brain unreachable: create a mission directly and follow it with
     `runMissionToSettled`, as the window does.
  5. If the brain has not answered after the window's existing slow-notice delay,
     say "One moment."
  It keeps a short in-memory chat history for wake requests, cleared after 5 minutes
  without one, so "Hey Veda, and tomorrow?" has context. One request runs at a time;
  a second one while busy is refused.
- `POST /api/voice/heard` `{ text }`: local-only (`requireLocal` plus the existing
  local-origin check), 2,000-character limit like `/api/brain`. Returns when Veda has
  finished speaking: `{ outcome: "reply" | "mission" | "unclear" | "busy" | "error" }`.
- `GET /api/voice/wake-config`: local-only. Builds `phrases` from the name setting
  and the accepted spellings.
- `GET /api/voice/status` gains a `wake` field: the server reads the listener's
  `/health` and returns its `state` (or `not-running`), for the Home chip.

### 3. Settings

Three new keys in `src/server/settings/schema.ts`:

| Key | Type | Default |
|---|---|---|
| `voice.wakeWordEnabled` | boolean | `false` |
| `voice.wakeWordMuted` | boolean | `false` |
| `voice.wakeWordSpellings` | string[] (letters and spaces only, max 12 entries) | `["vida", "vayda", "veeda", "vader"]` |

Mute is stored, not held in memory, so a restart never silently un-mutes the
microphone.

### 4. Controls in the app

- **Settings → Voice:** a "Hey Veda" switch, and the list of accepted spellings.
- **Settings → Services:** a "Wake word listener" row with start and stop, built like
  the Kokoro row.
- **Home screen:** a chip beside the Handy chip showing `Listening`, `Mic muted`,
  `Off`, or the problem (`No microphone`, `Not running`), with a mute toggle.
- **Launcher:** `veda.ps1` starts the listener the way it starts Kokoro, when
  `services/listener/.venv` exists. `stop-veda.ps1` treats it as it treats Kokoro.
  A running listener with the setting off holds no microphone.

UI strings read the assistant's name through `useBrand()`.

### 5. Safety and privacy

- **Approvals stay on screen.** `missionSpeech` already says "Please allow or deny it
  on screen" for a waiting mission; the heard runner speaks that and stops. The owner
  answers in the window or on the phone. No spoken "allow" is ever accepted.
- **Anyone can speak a request.** The existing approval gate on risky tool calls is
  the guard. Voice identity is a separate, later piece of work.
- **Audio stays on the PC.** Audio is held in memory only, never written to disk and
  never sent anywhere. Transcripts that do not match are dropped and not logged. The one
  exception is by design: after the phrase on its own and the chime, the next sentence
  that starts within 8 s is sent as the request whatever it says.
- **Matched requests are logged like typed ones.** The brain already records its
  events. One new event, `voice.wake.heard`, records the outcome and the request's
  length, with the text cut to 200 characters as the brain does.
- Windows shows its own microphone-in-use icon while the listener holds the
  microphone.

### 6. Failures

| Failure | Behaviour |
|---|---|
| No microphone, or it disappears | `state: no-mic`, retry every 5 s, chip says so |
| Veda server unreachable | Microphone released, keep polling |
| `/api/voice/heard` fails | Error tone, back to listening |
| Server busy with another wake request | Request dropped, back to listening |
| Brain slow or down | Existing behaviour: "One moment.", then Hermes fallback |
| Mission still running at the 180 s limit | Veda says it is still running |
| Model download fails on first run | `state: loading` with `lastError`, retry on next start |

The listener logs to `data/logs/listener.log`. It counts wake hits (count only, no
text) so false triggers can be judged after a few days of use.

## Measured so far, and still open

Measured on 2026-11-12 on the owner's PC (Core Ultra 7 258V, 32 GB), using speech
synthesised by Kokoro and played through the speakers, not the owner's own voice:

- The voice detector bundled with `faster-whisper` can be driven one frame at a time
  by calling its ONNX session with carried state; its per-frame scores match its
  whole-file scores to within 0.0003. No extra dependency was needed.
- Whisper `base.en` transcribed "Hey Veda" in three phrasings correctly each time,
  in 0.85 to 1.02 s per segment of 1.6 to 3.9 s, on the CPU. Model load takes 6 s.
- A "Vedanta" sentence did not match.
- With the dev server and the real microphone: a played clip woke the listener,
  Veda answered aloud, and the request returned after about 9 s (the mini brain
  itself took about 8 s that run; the first request after a cold start timed out
  in the brain and was spoken as "unclear"). Stopping the server released the
  microphone within 5 s; restarting it resumed listening unaided.

Still open, to be measured with the owner's own voice (Task 7 of the plan):

- How often "Veda" is transcribed as something outside the accepted spellings
  (`small.en` is the fallback model).
- How often other speech (calls, video) falsely matches.
- Processor and battery cost while people are talking near the PC.
- Delay from the end of a request to the first spoken word, with a warm brain.
- Whether Windows shows its microphone-in-use icon only while the listener listens.
- Whether biasing transcription toward the name (faster-whisper `hotwords`) helps
  without causing false matches on noise. It stays off unless measured to help.

## Testing

- `pytest` for `wake.py` (greetings, spellings, punctuation, bare name, name mid
  sentence, renamed assistant) and for `segmenter.py` on synthetic frames.
- `vitest` for `handleHeard` with injected dependencies (reply, unclear, hand-off,
  brain down, waiting for approval, busy, slow notice, history expiry), for the two
  routes (local-only, validation), and for the new settings parsers.
- By voice, with the window closed: one-breath request, wake then request, a request
  needing approval, mute, and service stopped.

## Architecture doc

`docs/ARCHITECTURE.md` is a verbatim export and says no voice need exists yet. Voice
output, dictation and clap wake are already in the code, and this adds voice input.

**Conflict to rule on.** `docs/ARCHITECTURE.md` line 397 says that if voice input is
ever wanted it is "an OmniRoute config line, not a new adapter", and line 415 lists a
project's own `faster-whisper` speech stack among things section 0 says JARVIS must
never build. This branch builds a local `faster-whisper` listener, on the owner's
decision of 2026-11-12. Per CLAUDE.md the doc wins unless the owner says otherwise,
so the owner should either confirm the exception (and have the doc updated at its
source) or ask for the OmniRoute route instead.
Proposed wording for the owner to add at the source, in section 2 under what Veda
owns:

> Voice is a channel into the Mission Router, not a runtime. A local listener turns
> speech into request text; the request then takes the same path as a typed one
> (mini brain, then Hermes) and is subject to the same approval policy. Approvals are
> never given by voice.

## Build order

1. Settings keys and the two routes, with the heard runner behind them (testable by
   posting text, no microphone needed).
2. Listener service: wake matcher and segmenter with tests, then microphone and
   transcription.
3. Services row, launcher and stop script.
4. Settings and Home screen controls.
5. Voice checks and the measurements listed above.
