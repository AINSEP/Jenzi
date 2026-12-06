# Fix brief for Undo attribution made Codex and agy edits silently un-undoable

- date: 2026-12-06
- agent: claude-code primary (Jenzi Coordinator)
- caught_by: peer review (Codex verify job jenzi-verify-555fd27)

## What I was told to do
Fix Undo overwriting owner saves made outside Jenzi during an AI turn (Job 2 cross-check finding 1).

## What I actually did
Wrote the brief jenzi-fix-job2-findings.md to "attribute native-engine writes only from the engine's own reported file edits" without naming the three engines or their receipt shapes. Codex implemented it for Claude `Write` only, and I committed it (555fd27) without asking how Codex/agy edits were handled.

## Why it went wrong
The brief said "native engine" generically. I didn't list Claude, Codex and agy with their edit events, and I didn't require a test per engine, so a single-engine fix passed every test the brief asked for.

## Guard idea
When a brief changes per-engine behavior, name each engine Jenzi supports and require one test per engine.
