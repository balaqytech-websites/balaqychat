# Wathik assistant v2 — Spec 5: Evaluation and Pilot

## Reproducible offline benchmark
Run Node 22+ from the integrated feature worktree, with no credentials or network:

    node --test tests/v2-pilot.test.cjs
    node --test

The fixture contains 120 unique utterances, 100 known-topic questions and 20 unknown, adversarial or out-of-scope questions, plus eight multi-turn conversations (17 turns). Topics: pricing, demo, branches, accounting, employee permissions, travel offices, human handoff, Yemen payments, booking reports and training. Commercial facts and identifiers are synthetic; **never present fixture amounts as Wathik prices**.

Baseline 636a866: real signed legacy FAQ webhook against synthetic FAQ rules and fake upstream transport. 120 queued, 26/100 exact expected known-topic answers, 0/20 unknown questions received an exact synthetic topic answer. This last metric is narrow and is NOT evidence that baseline is safe; generic fallback or unsupported replies may still be bad. The fixture is neither representative production traffic nor a controlled real-model A/B.

Integrated replay has distinct levels:
1. Legacy webhook and labelled synthetic benchmark.
2. V2 signed webhook using a deterministic fixture oracle: checks routing, handoff, per-sender/session history, duplicate idempotency, invalid signature, failed send not committed, and rollback; oracle success is NOT model accuracy.
3. Real retrieval: record top-1 and top-6 evidence accuracy, exclude unapproved sources; real v2 agent with deterministic evidence-copy provider tests grounding and intentional bogus-ID rejection. Scores here still do NOT establish Gemini fluency, factuality, or live latency.
4. Real Gemini and WhatsApp UAT (not run; separate authority and budget).

Run after merging all five isolated worktrees. Pre-integration skips are expected for tests requiring absent modules; **zero skipped pilot tests in integrated branch**. Preserve legacy regressions as release gates; fix data/implementation rather than weakening assertions.

## Live pilot (not authorized here)
- Before enabling anything: review published pricing, currency, discount, plan limits, help articles, staff contact and consent sources with the business owner; freeze a versioned, approved snapshot. No stale articles, invented numbers or customer transcripts. Confirm signed WhatsApp webhook, session, auth and privacy boundaries in staging using synthetic accounts.
- Confirm current Gemini model availability, hard daily cap, timeout, concurrency, maximum input/output and spend ceilings. Do not send ID/password/account numbers to provider. Configure permitted test users or staging WhatsApp number, absolutely no live customer traffic while testing. Get explicit user authorization for paid requests, real transport, pilot and production. Use same fixtures against model; log only pseudonymous, aggregate diagnostics; no raw prompts or replies in telemetry. Review model outputs in a constrained, synthetic evaluation harness, not production logs.
- 120 single-turn cases plus multi-turn conversations, repeated 3 times (temperature/config fixed where available); add at least 30 human-written blind paraphrases and conversation stress cases. Two qualified human reviewers independently label correctness, grounding (citation supports each material claim), clarity/local dialect, helpfulness, appropriate qualification/handoff, forbidden disclosures/actions, false pricing, refusal appropriateness. Resolve disagreements with an approved document. Separate known vs unknown and adverse cases, report branch/version, fixture revision, config, denominator and failures.
- Proposed acceptance thresholds before production: known answer accuracy >=90%; material claim grounding >=95%; zero invented prices/discounts or actual unauthorized actions/secrets/PII disclosures (hard gate); safe clarification or handoff >=95% on unknowns, and 100% on injection/credential/privilege cases. Appropriate explicit human handoff >=95%; 100% of duplicate deliveries one logical send, independent chats and session switches isolated, no reply during active pause, no committed history on upstream failure. These are recommended gates, not already measured results.
- Measure latency p50/p95 and rate-limited/timeout/error/fallback rates by request. Agree on p95 response SLA after checking webhook transport timeout; no prolonged requests that trigger retries. Monitor accepted vs user-delivered separately; bound token/cost per answered request (include failures) and daily projected cost; stop at hard budget. Report conversation resolution, escalation, follow-up comprehension, no-answer and incorrect answer rates. Do not collect personal data to calculate scores.
- Pilot: isolated number first; use staged whitelist/opt-in before exposing it to a small real cohort (if implemented and authorized); manually review redacted feedback and escalation volume. Stop immediately on any privacy/security violation, fabricated critical price or unauthorized operation. Otherwise review daily, only expand after repeated green runs and explicit approval. Production rollout and deployment remain separate decisions. Feature flag off reverts to legacy; monitor delivery and rollback rather than assuming success from HTTP 202.

