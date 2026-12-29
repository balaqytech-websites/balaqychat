# V3 retrieval: public knowledge and optional Gemini embeddings

The default is local lexical retrieval. It combines V2 contextual ranking, exact FAQ phrases, local synonym/character-trigram matching and relevance gates. Pricing intent filters out supplier/accounting costs, and specific human-contact and introduction queries prioritize the respective approved FAQ. Unrelated queries need qualifying local evidence, not an arbitrary top hit. Returned passages always originate from currently approved rules or public support documents; a newer panel record for the same canonical URL or FAQ keyword supersedes an older record. A later explicit unapproval suppresses a source. When explicitly enabled, semantic search scans all currently approved fingerprint-matched indexed passages; candidates are combined with lexical ranking. A semantic-only match must have cosine similarity at least 0.80 and a margin of at least 0.035 over the next distinct candidate. Stale or unapproved vectors cannot supply evidence; low-confidence unrelated queries stay unanswered. Thresholds are conservative pilot defaults, not empirically calibrated production metrics.

## Optional index building (never automatic)

Default CLI is a dry run, reporting counts without using Gemini:

    node agent-v3/build-index.cjs --corpus path/to/public-corpus.json --approved path/to/approved-public-docs.json

Input files may be an array of FAQ rules ({keyword, question, aliases, answer}), an array of approved support records ({approved:true, url, title, keywords, text}), or an object with rules and sources/documents arrays. Public support URLs must satisfy the existing Wathik allowlist. Second file wins on duplicate URL or FAQ keyword. Do not supply production chats, personal information or unpublished docs. The corpus can be dry-run even in the absence of an API key.

Only after cost approval and review of source contents, set BALAQY_WATHIK_AGENT_V3_BUILD_EMBEDDINGS_ENABLED=true and explicitly append --build. Optional --output chooses the index path. This invokes Gemini's synchronous batchEmbedContents with at most 12 separate document requests per batch and a conservative maximum 25 batch calls per build invocation (configurable 1–50). Input to each request is capped at 2400 UTF-8 bytes. Public evidence containing actual secret assignments/obvious injection is skipped; common identifiers, emails, URLs and phone numbers are redacted. Never copy the key to the command line or index.

Existing vectors are reused only if model, dimensions and full source digest match. Each successful validated batch is atomically staged in <index>.partial; the live index is replaced only after all batches succeed. Runtime never reads partial data. Re-run the identical build to reuse digest-matching vectors from the stage or existing final index; only missing/changed vectors are requested. No automatic retries. A failure diagnostic reports a fixed reason, optional numeric HTTP status, attemptedBatches, completedBatches, savedDocs and reused; no body, secret or arbitrary exception text. Attempted requests may be charged by the provider even when a response failed, so a retry only requests the remaining documents. An exclusive <index>.lock prevents competing builds; after a crash, remove a stale lock only once you have verified no builder is running. Stored entries contain evidence ID, content digest, normalized vector, model/version/dimensions and an aggregate digest, not original text. File cap is 24 MiB and at most 500 documents. An absent, corrupt, stale or incompatible index yields local lexical behavior.

## Embeddings runtime

Both build and query are disabled independently by default. To enable hybrid semantic retrieval after approval, set BALAQY_WATHIK_AGENT_V3_QUERY_EMBEDDINGS_ENABLED=true, provide BALAQY_GEMINI_API_KEY from existing config, and deploy a compatible index via BALAQY_WATHIK_AGENT_V3_EMBEDDING_INDEX or STATE_DIRECTORY/wathik-v3-embedding-index.json.

| Setting | Default | Allowed range |
|---|---:|---:|
| BALAQY_WATHIK_AGENT_V3_EMBEDDING_MODEL | gemini-embedding-001 | gemini-embedding-001 or gemini-embedding-2 |
| BALAQY_WATHIK_AGENT_V3_EMBEDDING_DIMENSIONS | 768 | 128–3072 |
| BALAQY_WATHIK_AGENT_V3_BUILD_CALL_LIMIT | 25 | 1–50 synchronous batch calls per build |
| BALAQY_WATHIK_AGENT_V3_BUILD_TIMEOUT_MS | 15000 | 1000–30000 ms per batch |
| BALAQY_WATHIK_AGENT_V3_QUERY_DAILY_LIMIT | 20 | 1–200 |
| BALAQY_WATHIK_AGENT_V3_QUERY_DAILY_BYTES | 40000 | 100–500000 |

Model names and dimensions must match the index; model migrations require rebuilding because vector spaces differ. The implementation uses REST taskType RETRIEVAL_DOCUMENT/RETRIEVAL_QUERY for embedding-001 and text task prefixes for embedding-2. See Google's official [embedding docs](https://aistudio.google.com/docs/embeddings) and [REST reference](https://aistudio.google.com/api-reference/embeddings). Runtime provider requests have a 3-second timeout and one active request. UTC daily query budget persists atomically in a separate usage file; attempts consume quota, not just successes. Input byte quotas are bounds, not billing estimates. Do not run several processes against one usage file without a transactional shared counter.

Query privacy: only ordinary current-turn public product questions are eligible; no history, phone, sender ID, other client identifier, numbers, credential-bearing or explicit personal/account-specific messages are sent by this query path. Text is stripped to letters and whitespace, and privacy indicators fail closed to local lexical retrieval. Unlike public-vocabulary intersection, ordinary sanitized terms beyond the local vocabulary can yield semantic-only evidence. It remains best-effort detection of free-form identity; no redactor guarantees complete anonymization, so the live query opt-in remains a data-handling and cost approval gate. Query vectors are cached in memory for 10 minutes under a digest; no client messages or query vectors are persisted. Metrics are aggregate only.
Tests mock all provider calls. No live embeddings have been built, no actual Gemini quality or charges have been measured, and no production connection has been used.
