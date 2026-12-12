# Memory Architecture & Navigation Index

This project separates memory into **four tiers** so AI sessions stay lean on context tokens without ever losing architectural principles or regressing on solved bugs:

| Tier | File / Location | Role |
| :--- | :--- | :--- |
| **1. Constitution (Always-On)** | [AGENTS.md](./AGENTS.md) | Non-negotiable domain invariants ("The Five Fences"), hexagonal boundaries, and Software Kitchen workflow. |
| **2. Regression Locks (0 Tokens)** | `tests/` + [.kitchen/kitchen.toml](./.kitchen/kitchen.toml) | Gate 3 `protected_tests` and `[[guard.boundaries]]` mechanically prevent regressions on every commit. |
| **3. Active Work Queue** | [.kitchen/STATE.md](./.kitchen/STATE.md) | Living sprint backlog, current priorities (Ponytail Audit #1–12), recent telemetry, and rollback tags. |
| **4. Historical Archive (On-Demand)** | [docs/history/engineering-log.md](./docs/history/engineering-log.md) | Full chronological log of solved incidents, architectural rationales, and root-cause audits (grep when debugging a specific subsystem). |

> **Rule for Solved Bugs:** Lock the fix in a unit/integration test (`protected_tests`), add a 1-line invariant to `AGENTS.md` *only* if a test alone cannot express it, and remove the finished item from `.kitchen/STATE.md` once merged and tagged (`feature/<slug>`).
