# Handoff: jenzi-dd → jenzi-82 (2026-12-17)

The owner asked jenzi-82 to read the jenzi-dd transcript, check every owner request, and show the owner what is **not done** and what needs carrying over. Transcript: /Users/la/.claude/projects/-Users-la-Programming-Jenzi/f0cfd704-7fd9-4d62-976c-abfaf9c4f7b6.jsonl

## Not done: carry over
1. **Free models in Jenzi** (owner 12-17: "fix this where you rolled your own bullshit instead of using Jini's"). Plan: ADS-memory/reports/plans/free-models-adopt-jini-runtime-1217.md. Module list: the private Jini handoff material (see CLAUDE.local.md), "Hand-rolled vs Jini". **Not dispatched.** Codex thread 01a268d5 returned "thread not found", and jini-0d says Codex is near its credit floor. Add the pointer to Jini/CAPABILITIES.md (jini-0d's request).
2. **apps.delete moves an app to Trash with no approval card** (project-tools.ts:123/:200). It's part of the same plan. Not fixed.
3. **Free-model stress test, Phase 2 (live runs)**: blocked by item 1. Phase 1 and the hand-rolled list are done. The owner had jenzi-driver2 stopped.
4. **Android: let the assistant tap through screens on the owner's Samsung SM-S908U.** adb is installed at /usr/local/bin/adb. Waiting on the owner's Wireless debugging pairing code plus IP:port and the main IP:port. Then: adb pair/connect, a screenshot, tap through Pass Around. The Jenzi wiring (agent-door 0.7.27, pinning @jini-ai/* to 0.7.27, adb tools in the assistant and the Phone panel, same on desktop and in the browser) was queued in the old Codex turn and should be checked for whether it landed.
5. **Phone error round trip** (owner: "test errors being seen from the phone and then going back to Expo and the agent can see it"). Codex's bridge (#34–#36) landed, but the owner retest is **not done**: rescan Pass Around, tap Test error, check the Phone panel, phone_logs and the assistant. Afterwards, have the assistant remove the Test error button.
6. **Codex's held next batch** (the night checkpoint recorded in the private lessons tracker (JPL)): items 9–13 (media library and agentic plugins), bug 21, item 14, bugs 25–36, and any Drive 3–8 items not yet landed. Held for the owner's go. Check CI on 781c069 first. `touch /Users/la/Programming/.artifacts/go-rn-ai-plan` hasn't been done.
7. **Drive 7/8 product bugs not yet queued anywhere:** a preview 400 shows as "Build an app to see a preview"; there's no warning when the browser and server code differ; the main chat couldn't read app files (apps.inspect now exists, needs a live check).
8. **Orc-BASH fixes** (bug 29 plan): logged only. The owner said not to start until they say.
9. **Readable app slugs** (bug 25): logged, not done.
10. **Design page: drag pieces inside a screen** (the historical Jenzi backlog (current in JPL), c97301e): owner said later.
11. **In-app AI module with the owner's Gemini key**: open question to the owner about which app gets it first.
12. **Dummy apps**: Dead Signal (paywalled Case 2) and Pass Around (agy/Nano Banana art, kuinetic/native) exist. "Keep driving hard with more dummy apps" continues once item 1 lands.
13. **Write-up**: ADS-memory/reports/plans/app-plugins-media-playground-1216.md exists. Its contents (media library, per-app backend, keys, SQLite, publishing plugins, playground, A2UI, charts) are part of the held batch in item 6.

## Done (owner asks)
- Desktop = browser: owner-window gates removed (Codex), browser microphone and screenshots.
- Secrets Save padding; Secrets scope security fixes (Codex, overnight).
- Trash icon on app cards in the top right; approvals inside the chat.
- Test agent approves local, free cards by itself.
- Always-on chat comes from Jini (0.7.27 published).
- Expo phone preview fixes: fast refresh, QR, dev controls, logs panel, red-screen/screenshot to the assistant, connected phones (Codex #34–#36). Live retest still open (item 5).
- Design canvas HTML/CSS question answered; the to-do is logged.
- adb installed.
- Echo Relay LAN server (pid 92012) stopped with the owner's OK.
- Night pause honored; Playwright browser closed.
- QA Drives 3–8 logged in ADS-memory/reports/live-qa-1216.md; bugs 22–36 in the historical Jenzi bug list (current in JPL).
- Owner question "did Jenzi build its own model system?" answered; the list is in jenzi.md.

## Running state
- Jenzi dev server: task bt5ttspd7 (owned by jenzi-dd, so it dies when jenzi-dd is shut down; restart with `npm run dev` from the Jenzi root). It serves 127.0.0.1:5410.
- Waker btrjp9ryu (inflight check every 10 minutes) also dies with jenzi-dd.
- A stray qa3-kuinetic-card.png sits at the repo root. Don't commit it.

## jenzi-82 verification (2026-12-17)
I checked all 58 owner messages in the transcript. The list above holds up. One more item:
14. **The Pass Around Reverse button doesn't play the tween backwards** (owner 12-17 00:49). It was never logged or fixed. It's now bug 37 in the historical Jenzi bug list (current in JPL).
The owner's message "fix this where you rolled your own bullshit instead of using jini's" (19:44) is in the transcript, so it's a direct owner go for items 1 and 2. The other copies Jenzi made of Jini's code are in ADS-memory/reports/hand-rolled-vs-jini-1217.md (c8530b7).
