---
description: Update project records and save the conversation
---

If relevant, track the merge of the latest PR/MR/branch of this session. Then update docs, plans and ADRs (only if relevant). Close the relevant beans (if relevant). Delete the worktrees created while doing the work, if work is completed and if worktrees were created.

Check for Docker volumes created by this session's work, including test volumes created by delegated agents. Agents should identify and clean up their own disposable test volumes as soon as their work finishes. Before removing any volume, verify that this session created it, that it contains only disposable test data, and that it is no longer needed or in use. Ask before deleting data unless the user has explicitly authorized that deletion. Remove only the verified volumes by name; do not run `docker system prune` or a broad volume prune. If ownership or safety is unclear, leave the volume in place and report it. Report any cleanup that could not be completed.
