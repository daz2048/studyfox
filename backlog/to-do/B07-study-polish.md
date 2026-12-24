# B7 — Study polish from Gizmo's quiz features

**Status:** To do · **Priority:** P2 · **Size:** S–M · **Depends on:** none · **Related:** [B6](B06-practice-test-without-ai.md)

Small study-quality wins that need no AI. Hints are built (see below); hiding options and study scope are not, and `starred` exists on cards but no study scope uses it.

- **Hints** ("What are Hints?", 15504721). **Built in [B24](../partially-done/B24-gizmo-gamification.md):** a Hint button on typing, multiple choice,
  multi-select, order and match questions (`features/study/hints.ts`), paid for in gems from the shop. Gizmo reveals the first letter of a typing
  answer or removes one wrong option; nothing here needs AI.
- **Hide options initially** ("Can I change the questions I'm asked when quizzing?", 13015455). Hides multiple choice options until you
  tap, so you try recall first. A toggle in the same Style panel and in Settings.
- **Study scope** ("What are Study Paths?", 16884622; Learn deck offers the entire deck, one part, or only due cards). Local
  equivalents: study only due cards, only starred cards (`starred` already exists), or one chunk of N cards of a deck. Where:
  `buildStudyQueue` in [queue.ts](../../apps/web/src/features/study/queue.ts) and a scope control on the deck page.
- **Skip:** Lightning rounds and Speed runs are XP-driven. XP, Hearts, Coins and the Shop are out of scope
  ([01-product-scope.md](../../docs/01-product-scope.md)).
