# git -C on a plain folder reported the parent repo (2026-12-14)

**What I got wrong:** I inventoried repo copies with `git -C <dir> status` and `rev-list`. `pr4-66497708` was only a folder of CI logs, not a repo, so git walked up and reported the main Jenzi checkout's 68 changed files and 5 unpushed commits. I told the owner that this copy held unsaved work.

**Cost:** I alarmed the owner and asked them a decision they never needed to make.

**Check next time:** run `git -C "$d" rev-parse --show-toplevel` and compare it to `$d` before trusting any git count for that folder.
