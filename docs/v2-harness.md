# Wathik Agent V2 — Gemini harness

Opt-in at the shared engine feature flag; no provider is called when the v2 route is not enabled. Existing BALAQY_GEMINI_API_KEY is reused, not copied or logged. Optional v2-only environment settings:

| Setting | Default | Upper bound |
|---|---:|---:|
| BALAQY_WATHIK_AGENT_V2_MODEL | gemini-3.5-flash-lite | Gemini model name only |
| BALAQY_WATHIK_AGENT_V2_DAILY_LIMIT | 25 | 1000 calls |
| BALAQY_WATHIK_AGENT_V2_DAILY_INPUT_BYTES | 150000 | 25000000 serialized UTF-8 bytes |
| BALAQY_WATHIK_AGENT_V2_CONCURRENCY | 2 | 8 |
| BALAQY_WATHIK_AGENT_V2_TIMEOUT_MS | 3000 | 5000 ms |

Quota is atomic through the existing JSON state writer in a single process and persists in STATE_DIRECTORY/wathik-agent-v2-usage.json. It rolls over at UTC midnight; each reserved attempt (including failures) consumes quota, with a maximum output budget of 400 model tokens per call and a maximum input body of 16 KiB. Input bytes are a cost guard, not actual token count or a dollar price estimate. Deployment should use one application process per state directory; concurrent processes would need a transactional shared counter before scaling. Invalid or out-of-bounds config values revert to conservative defaults. Corrupt budget state fails closed.

When three consecutive model requests fail, provider calls pause for 60 seconds; only one probe is allowed after the cooldown. No automatic retry within a webhook. Model response schema and local validation enforce shape, stop reason, max response size, kind, and source identifier bounds. The agent separately enforces grounding, approved evidence and safe fallback; schema validation alone does not guarantee factual accuracy.

Input redaction removes common URLs, emails, long numeric identifiers, tokens and named identity fields and rejects explicit credential/name-sharing phrases. General password recovery questions and approved reset instructions remain eligible; evidence containing explicit secrets or obvious embedded model instructions is redacted before the provider request. Free-form redaction is best-effort, not proof that every personal name or sensitive reference is removed. Keep production off until data handling and actual model behavior are accepted. Do not include private knowledge or identity data in evidence, prompt or system instructions. No individual conversation IDs, content, source IDs, secrets or payloads are retained in telemetry. Staff panel reads aggregate current process metrics and the last coarse outcome/reason/source count through the existing authenticated FAQ endpoint. Metrics reset on restart; persistent budget does not. No external tracing collector. Panel indicates pilot-restricted versus general availability, or an invalid test-number configuration. Authorized staff may enter an exact JID or international number (with + prefix) to pause for 30 minutes or resume and clear temporary memory. The panel requests explicit confirmation, clears the field afterward, and does not display a customer list. The server rechecks session, pilot restriction and authorization.

Synthetic tests exercise mocked provider requests only; no live Gemini billing, model-quality result or WhatsApp delivery is verified.
