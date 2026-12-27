---
name: improve-ci
description: Find, measure, and propose CI speed improvements that remove unnecessary work, with clear savings and merge risks.
---

# Improve CI

I am tired of our CI being so slow. I know we can make it at least 2x faster. Aim for 4x.

Find places to break things up and parallelize. Use the T3 Code repo on Github for inspiration, they've managed to get releases across half a dozen platforms built in under 10 minutes.
Open PRs for the wins you find. Label each one "CI Win" at the top of the description, and clearly state the following near the top:

1. The immediate improvement, i.e. "2m31s -> 1m54s (x% reduction)
2. Estimated time and cost savings over 30 days in the codebase (30 days: 852 hours -> 205 hours (~$85 in savings)
3. Risk associated with merging (high, medium or low)

Rank all the PRs you open in your response to me, sorted by size of win and risk (high win low risk at top). If you find enough wins, ask me for permission and I'll let you start to auto merge the low risk ones

## Clarification

Prioritize reducing time by removing unnecessary or repeated work, rather than by increasing total compute. Parallelism can trade elapsed time for more compute; make that trade-off explicit and ask before pursuing a compute-increasing approach. Separate observed results from estimates, and distinguish elapsed time, runner time, and actual cost. Do not claim a 2x or 4x improvement without evidence. Do not merge or enable auto-merge without explicit permission.
