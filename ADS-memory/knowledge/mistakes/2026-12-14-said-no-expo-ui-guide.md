# Said no Jini guide mentions Expo UI (2026-12-14)

**What I got wrong:** I told the owner that no Jini guide covers `@expo/ui`. I had searched the Jini working tree, which has no `expo-rn` folder. The published @jini-ai/agent-plugins 0.7.21 has the `expo-ui` and `expo-native-ui` skills.

**Cost:** I gave the owner a false claim while they were already frustrated, and put a wrong fix into the Codex job, which I then had to correct.

**Check next time:** search the published package with `npm view … dist.tarball | tar tz`, or the version Jenzi installs, not only the Jini checkout.
