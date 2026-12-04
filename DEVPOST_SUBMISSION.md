# StudySplit - Devpost Submission

## Elevator pitch

StudySplit turns lecture notes into atomic flashcards while making hybrid AI routing visible instead of hidden. Students see whether each generation used the on-device or cloud lane, why that route was chosen, how long it took, and whether every call stayed local.

## Links

- Live Demo: https://draarivpatel-ui.github.io/studysplit/
- Repository: https://github.com/draarivpatel-ui/studysplit

## 60-second judge demo script

- **0:00-0:12** Open the live demo and click **Run 30s Judge Demo**. The above-fold proof card loads a realistic three-exam, fourteen-day crunch, runs the deterministic spaced-split scheduler, and shows completion, balance, spacing, and the day-by-day load chart.
- **0:12-0:20** Click **Load sample**. The textarea fills with photosynthesis notes that intentionally include one duplicate sentence.
- **0:20-0:32** In **Route override**, choose **Force on-device demo**, then click **Split into cards**. In **Route monitor**, point out the active on-device lane, reason, latency, probe state, privacy badge, and the deck reporting 9 cards with 1 duplicate collapsed.
- **0:32-0:42** Change **Route override** to **Force cloud fallback demo** and click **Split into cards** again. The **Cloud** lane becomes active, **Last leg** changes to `cloud`, and the run history records both lanes.
- **0:42-0:53** Scroll through the flashcard deck. Each card shows a question, answer, difficulty tag, duplicate count when present, and source-line provenance.
- **0:53-1:00** Click **Export JSON** to download `studysplit-deck.json`; point out that **Print deck** is enabled for a printable revision copy. Close by explaining that the public deployment uses clearly labeled deterministic demo mode because no Firebase key is shipped.

## Inspiration

Students often leave lecture with dense notes and good intentions, then lose time turning those notes into review material. StudySplit started from a simple question: what if converting notes into flashcards also taught people how hybrid AI works?

The hackathon constraint made routing the interesting product surface. Instead of hiding whether inference happened locally or in the cloud, StudySplit makes the lane, reason, latency, fallback behavior, and privacy evidence part of the learning tool.

## What it does

StudySplit converts pasted lecture notes into atomic question-and-answer flashcards. It tags cards as easy, medium, or hard, collapses exact and near duplicates while preserving source lines, exports deterministic JSON, and creates a printable deck.

Its route monitor shows the selected inference leg, the reason for that route, latency, probe state, and a per-call route ledger. A privacy badge appears only when every completed call stayed on the on-device path. If the browser probe is absent, unavailable, stalled, or the on-device execution errors, the app uses cloud fallback behavior instead of dead-ending the student.

The repository also includes a deterministic demo transport. Since no Firebase key is shipped publicly, the live static deployment remains useful while labeling demo output honestly.

## How we built it

StudySplit is a static web app built with HTML, CSS, and JavaScript modules. The core logic is split into small deterministic modules for note splitting, question generation, difficulty tagging, duplicate collapse, export formatting, routing decisions, and demo generation. The browser interface is a thin layer over those modules.

`js/firebase-ai.mjs` contains the Firebase AI Logic integration. It loads local Firebase configuration, initializes App Check when configured, creates a `PREFER_ON_DEVICE` hybrid model and an `ONLY_IN_CLOUD` model, supplies structured output schemas for both lanes, and reads `response.inferenceSource` as route evidence when a real Firebase response is available.

The routing layer exposes a decision table for available, absent, downloadable, downloading, unavailable, error, degraded, and stalled probe states. A user-initiated run calls device-model initialization inside the click handler to respect Chrome's user-activation requirement. The automated suite uses Node's built-in test runner.

## Challenges

Chrome's Prompt API availability is more nuanced than a boolean. The probe can report downloadable, downloading, unavailable, or error states, and it can throw or stall. Building a decision table for those states was more important than simply checking whether `LanguageModel` existed.

The second challenge was honesty in the public demo. A real Firebase path needs project configuration and App Check setup that cannot be baked into a public repository. StudySplit therefore separates real Firebase wiring from a clearly labeled deterministic demo transport. The demo is useful for judges and students, but it never claims to be a live model response.

Structured output also differs across lanes. The implementation keeps separate on-device and cloud parameter shapes while validating all output against the same local card contract.

## Accomplishments

- Built a working static flashcard splitter with deterministic fallback behavior.
- Added a one-click judge proof that schedules three exams across fourteen days, then reports completion, balance, spacing, and daily load without network access.
- Made hybrid routing a visible product feature instead of an implementation detail.
- Implemented Firebase AI Logic hybrid wiring with structured output and App Check initialization.
- Added explicit probe timeout and cloud retry behavior for failure cases.
- Added deterministic exports with duplicate provenance and printable HTML escaping.
- Built a deterministic `node:test` suite covering routing, card processing, demo generation, Firebase normalization, export behavior, and server path safety.
- Captured real browser screenshots and produced a narrated demonstration video.

## What we learned

Hybrid AI is a user-experience problem as much as an API problem. People need to know where inference happened, why it happened there, and what happens when the preferred lane is unavailable.

Firebase AI Logic's `PREFER_ON_DEVICE` mode gives a useful high-level contract, but production behavior still depends on browser state, user activation, model download state, structured output differences, and the actual route evidence returned with each response.

## What's next

The next step is a real-device matrix across Chrome versions and hardware profiles, with logged probe timings and a small study-deck benchmark. StudySplit could then tune prompts per lane, persist decks locally, and add spaced-repetition review.

A production deployment would use enforced Firebase App Check, a real Firebase project, stricter schema validation, and expanded tests against live model responses without committing keys.

## AI-assistance disclosure

AI assistance was used to implement, test, debug, document, and prepare submission assets for StudySplit. The generated source was reviewed and executed locally, and the public demo remains explicit about when it is using deterministic demo generation rather than a live Firebase model response.

## Local verification

Requires Node.js 22 or newer. The exact local test command is:

```bash
npm test
```

The `package.json` script runs `node --test tests/*.test.mjs`.
