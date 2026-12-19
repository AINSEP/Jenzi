# idb_companion printed every API key into the session

- **What:** I ran a new binary, idb_companion 1.1.8 (`--list`), in my normal shell. It logs its whole environment on startup, so every API key and token in the shell's environment was printed into the Claude session output.
- **Cost:** the keys are now in this session's transcript. The owner was told and should consider rotating them.
- **Fix:** `~/.local/bin/idb-sim` always runs idb with `env -i` (only HOME, PATH, TMPDIR and LANG).
- **Lesson:** run any new or unknown CLI with a scrubbed environment (`env -i ...`) the first time, until you know what it logs.
