# Wathik Agent V2 — local integration result

Baseline main 636a866; development only. Existing production path remains untouched and feature is off by default. No packages installed, paid AI calls, real customer messages, production credentials, or external deployment.

## How to run
Node 22+ already installed: node --test --test-reporter=spec. Browser/HTTP and signed webhook tests use synthetic/fake upstreams. With no flag, legacy paths behave as before. Enable only in an isolated environment:
- BALAQY_WATHIK_AGENT_V2_ENABLED=true
- BALAQY_WATHIK_AGENT_V2_TEST_JID=<the exact authorized test JID, e.g. syntheticdigits@s.whatsapp.net or @lid>
- BALAQY_GEMINI_API_KEY=<existing secret, never commit>
- BALAQY_WATHIK_AGENT_V2_MODEL (default existing gemini-3.5-flash-lite; provider availability not confirmed live)
- BALAQY_WATHIK_AGENT_V2_DAILY_LIMIT (default 25 attempted calls/day)
- BALAQY_WATHIK_AGENT_V2_DAILY_INPUT_BYTES (default 150000)
- BALAQY_WATHIK_AGENT_V2_CONCURRENCY (default 2)
- BALAQY_WATHIK_AGENT_V2_TIMEOUT_MS (default 3000)
- isolated STATE_DIRECTORY; never reuse production data when running fixtures.

The v2 route is enabled only for enabled localOnly FAQ mode. A configured, valid test JID restricts v2 to that sender; others remain legacy. Malformed configured JID falls back to legacy. Only intentionally unset/empty test JID would permit v2 for all eligible senders; never do this before production authorization. Existing signed webhook, session, message freshness, idempotency and panel auth are unchanged. Queue acceptance 202 is not proof of WhatsApp delivery.

## Integration evidence
- Initial baseline: 26/100 exact expected known-topic answers, synthetic FAQ and mock delivery, not production logs.
- Real offline retrieval (not embeddings): before improvement 71/100 top1, 73/100 top6; after improvement 96/100 top1 and 98/100 top6. Unknowns in the fixture did not yield candidate evidence (0/20); this is not a global safety guarantee.
- Actual full pipeline: signed webhook, conversation state, selected approved evidence, agent grounding, real harness request/response parser, fake Gemini response, mock WhatsApp. 120/120 queued and duplicate replay ignored; known answer 86/90 (95.6%, excludes handoff), 0/20 unknowns received an exact fictional topic answer. Deterministic evidence-copy fixture, not live model inference quality. 96 mock provider calls.
- 8 synthetic multi-turn conversations, hidden cross-chat context, stale/signature/session rejection, worker budget/failure, prompt injection, redaction, unsupported price rejection, manual pause/reset races, disabled flag rollback, panel auth and privacy regressions. 100 automated tests passing, no skips.
- These are controlled test cases, not evidence of production accuracy or customer support resolution.

## Remaining gates
1. Review the currently published FAQ/help articles/real pricing/currency/limits and support handoff contact with owner. No production data was copied.
2. Confirm model and API policy, opt-in data disclosure and paid test budget; run both natural-sounding and adversarial blind prompts in authorized staging with synthetic data. Live Gemini has not been called. Lexical safeguards cannot prove semantic entailment; use independent reviewer as described in evaluation plan.
3. Test real WhatsApp delivery, upstream timeout/retry behavior, manual handover and actual delivery callbacks using a test sender. Persisting transcript/pauses through restart, true short-message batching, automatic proof of a human outbound response, and multi-process quota are not implemented. Memory is bounded, process-local, redacted, TTL 30 minutes; pause/reset is staff-authenticated and process-local. A sent/accepted reply cannot be recalled. Handoff gives vetted contact when available; no claimed staff notification or lead/payment/account write. Real dollar cost needs measured provider usage and pricing, input byte cap is only a conservative limit.
4. Only after an approved real pilot, consider PR/merge and then separate production rollout. Roll back by flag off; old path preserved. Do not expose v2 to all users at the same time as enabling pilot.
