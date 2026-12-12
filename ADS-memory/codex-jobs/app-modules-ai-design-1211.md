# Codex job: add an `/ai` module to the app-modules design (read-only design, 2026-12-11)

Owner request: `@jini-ai/rn-app-modules` gets an **`/ai`** subpath. It lets a generated React Native/Expo app (also web) talk to an AI agent. Example: an interview-coach app where the AI and the user talk by voice back and forth. Inputs are voice (live conversation and push-to-talk), images, video and documents. Outputs are text and spoken voice.

Design only. The only file you change is `ADS-memory/reports/plans/app-modules-design.md`: add an `/ai` section in the same style as the other modules, and update the module list, build order and risks. Keep the owner-decision paragraph.

Cover:
1. **Client** (`/ai/client`, `/ai/expo`, `/ai/web`): a chat/session hook (React state lives in hooks, not inline in components), and live voice: mic capture, streaming, barge-in, turn-taking, playback. Say exactly what works in Expo Go and what needs a development build (for example WebRTC). Attachments go through the existing `/uploads` module.
2. **Server** (`/ai/server`): AI provider keys never ship in the app. The server proxies or mints short-lived session tokens. Also: per-user quotas, rate limits and cost caps tied to `/accounts`, and moderation hooks tied to `/moderation`.
3. **Swappable providers**: text and vision models (Anthropic Claude, OpenAI, Gemini); realtime voice (OpenAI Realtime, Gemini Live, others), or speech-to-text plus text-to-speech pipelines (for example Deepgram, ElevenLabs). Same keyed-registry pattern as the other modules. Check current provider docs and note anything you could not verify.
4. **Reuse Jini first**: read `/Users/la/Programming/Jini/CAPABILITIES.md` and the `@jini-ai/chat`, `agent-runtime` and `protocol` packages. Say what the `/ai` module reuses vs builds new. "Agent" here means app-defined instructions plus tools for the app's end users; it must not reach Jenzi's builder tools.
5. **Privacy and safety**: recording consent, retention of audio, images and video, minors, and prompt-injection from user-uploaded files.
6. **Testing**: a fake provider for `/ai/testing`, plus one real-AI eval idea (the interview-coach flow).
7. **Where it fits** in the build order (it needs `/accounts` and `/uploads`), plus open questions for the owner.
