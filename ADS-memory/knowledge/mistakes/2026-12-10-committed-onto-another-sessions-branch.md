# Committed onto another session's branch

- **What:** I ran `git commit && git push origin jenzi/visible-shell` in the main checkout. Another session had switched that checkout to its local branch `chore/tsrs-oxlint`. So the commit (fe22c40) landed on their branch, and the push sent nothing new.
- **Cost:** a stray commit on someone else's unpushed branch, a recovery cherry-pick, and a message to the branch owner.
- **Guard idea:** in a shared checkout, run `git branch --show-current` before every commit, or always commit through a temp worktree created from `origin/<branch>`. `git push origin <branch>` pushes the local branch ref, not HEAD.
