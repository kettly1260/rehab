# Experimental S3 append-only sync core (not production-enabled)

This is an isolated protocol experiment for S3 implementations that support
ordinary PUT/GET/ListObjectsV2 but do not support reliable conditional writes.
Stage 5 offers an explicit S3 compatibility preview in the real settings UI only when S3 is selected. No hidden global flag is required; default local/strict modes remain unchanged. Saving configuration performs a native local CAS only, not cloud upload or seed. Do not deploy this candidate before independent review.

## What is tested

- Explicit `append-only-v3` transport construction, HTTPS, frozen credentials,
  SigV4 for both object requests and sorted paged bucket listing.
- Only `rehab/sync-v3/commits/<SHA256>.json` is writable. Each object carries a
  random nonce (deterministic for the same unacknowledged local transaction)
  and commits an entire operation batch. Existing different bytes are refused,
  identical retry is a no-op, new PUT is read back and verified.
- No shared manifest, no deletion/compaction, no unconditional legacy path,
  no dependence on ETag or If-Match headers.
- Strict bounded XML listing, URL encoding, complete parent graph and content
  verification. Missing prior-seen independent tips as well as missing DAG
  parents are errors. 4,096-commit, 16 MiB per commit and 64 MiB total read bounds
  fail closed; these are experimental limits, not production retention policy.
  Bounded bitset ancestry avoids recursive traversal; preflight rejects writes
  beyond known capacity before publication, with a warning at 75%.
- Clock-independent causal observed-delete protection: only explicit restore
  referencing all relevant observed tombstones permits a live descendant.
  Conflicts retain both immutable source commits; orchestrator refuses to
  overwrite the local snapshot if conflicting heads remain.
- A callback contract for complete trusted native records, applied causal
  frontier, pending local changes, and immutable local CAS receipt. Dirty pull
  fails rather than creating a false causal relationship. The QA adapter uses native CAS capture/commit fences and scoped receipts. A separate verified, bounded cache avoids repeat GETs without substituting for complete LIST.

Run:
```
node --test test/s3-append-only.test.mjs
PLAYWRIGHT_EXECUTABLE_PATH=/path/to/chromium node tools/s3-append-only/browser-probe-pure.mjs
```
The second command drives two isolated Chromium contexts with actual
WebCrypto and IndexedDB native transactions against intercepted synthetic HTTPS
origins. It does not contact an actual S3 provider or use personal data.

## Remaining production acceptance gates

1. Review the explicitly selected S3-compatible preview option connected to the native
   storage facade, capturing a *complete* trusted snapshot with revision
   fencing (including cold Coach/history collections). Store the causal
   frontier, exact revision projection and all record changes in the same
   `commitStagedSnapshot` transaction. Keep the current configuration
   transaction/debt/target fence; never infer consent from saving config.
2. Existing entity business rules must survive the projection: nested
   prescription stop and dosage merges, trainer state, advice versions,
   daily activity source fields, singleton health/AI records and the
   existing encrypted AI conflict resolution. The generic experimental
   deterministic display winner is not a substitute for those rules.
   The QA UI presents competing versions from immutable source commits and
   allows deliberate resolution with causal parents; production visual and
   all-domain regression remain required. Persist explicit
   user undo/restore intent; ordinary edits and old backups are not restores.
3. Existing full snapshots carry non-entity settings: voice/rate/cardio,
   health goal/plan settings, weekly plans, preferences, AI templates,
   non-secret configuration and other runtime fields. The candidate now serializes explicitly allowlisted settings; complete audit
   and round-trip acceptance remain necessary. Preserve local-only settings; audit the existing
   key-store separation and encrypted AI payload. Never serialize CFG_KEY,
   sync receipts, native keyMap, tokens or other authentication secrets.
   Do not directly clone remoteDb over the local database. Existing
   prepareRemoteSnapshotDb only removes syncMeta; it is not a full secret
   scrubber by itself.
4. Explicit migration/cutover: ask the user to close old writers, validate
   the v2 manifest + snapshot and every incremental reference, verify the
   old manifest remained identical throughout its read, merge safely with
   complete local records, and publish a v3 root commit. Keep v2 read-only
   and never overwrite it. Upgrade all writers; no silent mixed-version
   guarantee. Preserve the existing Health Bridge inbox path independently.
5. Verify production retention/checkpoint and bounded read design: no deletion
   without safe proof; an S3 provider must allow ListBucket/GetObject/
   PutObject and consistent discovery. Eventual listing may temporarily
   omit unseen concurrent writes, so later enumerations must rediscover
   all commits. Previously observed omission must fail closed.
6. Add opt-in controls, migration preview, conflict review, status/error
   messaging, cache policy, resource budgets, and browser regression for
   actual app routes, backup/restore, PWA and WebDAV. Current v2 remains
   protected by its original conditional write tests.

This is not an equivalent replacement for Rehab's complete cloud sync and is
not suitable for enabling on a production bucket before those gates pass.

### Explicit epoch checkpoint now implemented in QA

- Checkpoint inspection is read-only and returns an exact cloud-state review
  token. Creation requires explicit confirmation, a clean native snapshot,
  an applied receipt covering the entire old history, no unresolved
  conflicts, and user confirmation that all other writers have stopped.
- A deterministic genesis contains every currently live and deleted record;
  live entries remain live, tombstones become explicit delete operations in
  the new causal epoch. Resolved conflict alternatives remain in their
  original immutable source objects. Unresolved conflicts block checkpoint.
- Genesis is written and verified first under a new content-addressed epoch
  prefix, then the immutable descriptor (parent, covered commit IDs, tips,
  genesis ID) is published. A failed genesis without descriptor is inert.
  Same old history produces the same descriptor/genesis identity. Registry
  forks, missing objects or changed sealed prefixes fail closed.
- An updated stale client cannot write until it explicitly joins; joining
  with dirty local changes fails. A clean new client replays the sealed old
  graph and verifies the deterministic genesis once. Thereafter every
  operation still lists all sealed prefixes, and verifies exact identity
  against each descriptor. Native snapshot and new epoch receipt commit
  atomically. No old commit or descriptor is ever physically deleted.
- 4,096 current commits/64 MiB, 16 MiB single genesis and 64 epochs are hard
  resource bounds. Full LIST is mandatory even with cached bytes. At eight
  seconds per commit 4,096 submissions is 9.1 hours of continuous writes;
  the explicit checkpoint enables a fresh current epoch.

### Residual production blockers / recovery boundary

Actual provider CORS/ListBucket/GetObject/PutObject authorization and LIST
consistency must be verified on the intended provider; only synthetic
no-conditional-header HTTPS transport and real browser application fixtures
have been tested. The old strict S3/WebDAV protocol remains untouched.

No unconditional write protocol can prevent an older incompatible writer
from writing to a previous immutable prefix. An updated client detects new,
missing, or competing sealed objects and stops rather than losing data.
There is not yet an automated causal repair/export-and-rejoin wizard for
late writes or competing checkpoints. Preserve **all** original cloud
objects, pause other devices, export complete local backups using existing
Backup and Export, and manually reconcile both histories in a separate
verified candidate. Never delete the late object, reset receipt, or silently
reseed. Explicit recovery/import of both causal histories and a safe
activation guard remain required before calling this production-ready.

Large snapshots exceeding the single 16 MiB genesis cap require a future
split checkpoint protocol. Long epoch chains increase LIST/request cost;
this candidate bounds the chain at 64 and does not delete prior archives.
Mixed older client operation is not supported. The preview is deliberately opt-in and must not be released until these constraints and the intended provider pass independent review.


### Scope switching and release cache boundary

Configuration changes retain prior compatible-mode receipts keyed by the
exact SHA-256 identity of mode, space, endpoint, region, bucket and access
key ID (never secret). Returning to a known target restores its causal
frontier and pauses background upload until an explicit download or
confirmed manual upload; different buckets/accounts cannot reuse it. Up
to eight inactive scopes are preserved without eviction; at capacity the
configuration change fails with a backup/review message. Local backup
restore parks only existing local receipts and does not accept imported
receipts. A new target with existing remote history cannot be reseeded
from a device that has no matching receipt.

All new compatibility runtime modules are listed in the current-release
lazy cache and the release fingerprint/manifest scanners. Only the small
scope-archive helper is precached to permit local settings changes offline.
The new lazy runtime uses the current release cache only, never a stale
previous-release module. No S3 responses or credentials are cached by the
service worker (cross-origin requests bypass this cache).
