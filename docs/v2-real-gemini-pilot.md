# Real Gemini pilot — 30 Dec 2026

Authorized by the owner; existing Gemini key held outside Git, not printed. Model list endpoint returned HTTP 200 and gemini-3.5-flash-lite is available. Tests use fictional FAQ text and signed synthetic webhook input; actual WhatsApp transport is replaced by local fake 202. No production data, no credentials stored or committed, no real customer message.

## Results and changes
Round 1: 23 synthetic turns; 14 attempted generation requests (12 HTTP 200, one 503 and one timeout). 18 accepted by fake queue. Model returned useful Arabic responses for demo, roles, accounting, payment and training, but comparative price responses could be too conservatively rejected; temporary fallback paused chats. Four unknown/unsafe requests got clarification/referral without model invocation. Recorded 4,882 tokens from successful API response metadata.
Corrections: comparison verifies each named plan and unit separately; relevant approved exact evidence fallback for malformed/unavailable model output; only explicit human request causes pause. Tests added for swapped/mixed amounts, sensitive-data marker, restoration after API failures, deterministic human request.
Round 2: 13 synthetic turns; eight requests, eight HTTP 200; 12 queued, one correctly paused after explicit employee request. Actual model gave correct comparative pricing; follow-up was no longer ignored but ordinal question and branch/travel questions needed better retrieval and grounding. Recorded 3,304 tokens.
Corrections: bounded prior topic retrieval for elliptical ordinal questions, source-segment selection for a unique named or ordinal plan and strongly relevant approved limits/travel FAQ fallback. No guessing when plan reference is ambiguous. 113 offline automated tests passed (no skips). Synthetic retrieval top1 96/100, top6 98/100; exact whole-answer metric 83/90 offline pipeline (some narrower answers deliberately quote only relevant source segments); 120/120 synthetic webhook deliveries, 0/20 unknowns echoed a fictional topic answer.
Round 3 focused retest: three requests, all HTTP 200. Actual model correctly answered three of three:
- travel: can register travel service data and track orders from office dashboard (fictional fixture).
- plan pricing: fictional Start 100 riyals annually, Team 200 annually.
- "والثانية كم؟" answered only Team, fictional 200 annually.
Round 3 recorded 1,204 tokens. Two normal responses took 4.5s, one 1.2s. This is not a measured WhatsApp SLA.

Total run budget: exactly 25 attempted generation requests, 23 HTTP 200, two failed (one 503, one timeout). Reported usage 9,390 total tokens (7,520 prompt and 1,870 candidate tokens); unavailable responses do not report usage, actual bill may differ. No additional generation attempts without an agreed budget. This is a development pilot on synthetic facts, not an independently reviewed unbiased accuracy benchmark or proof of production readiness.

## Next gate
Require customer-service-approved real FAQ and support corpus copied without credentials or customer data. Audit values/currency/contact and per-source approvals. Further blind real-model pilot and a separate authorized WhatsApp test sender/HTTPS receiver; verify interactive delivery, latency, retries and handover. Keep existing production untouched, flag off; no deployment. The exact test runner is ops/pilot-gemini-v2.cjs and requires explicit --live plus private API key; use --max-calls=N to cap each run and obtain approval for further cost. 
