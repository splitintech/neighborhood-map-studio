# neighborhood-map-studio implementation and acceptance plan

30 December 2026 · Implementation and acceptance record · [Functional readiness audit](https://github.com/splitintech/neighborhood-map-studio/blob/8e26f1c813a9d58039ebd85346b616562da1dffe/docs/audits/2026-12-30-functional-readiness.md) · [Planning baseline](https://github.com/splitintech/neighborhood-map-studio/commit/8e26f1c813a9d58039ebd85346b616562da1dffe).

**Starting point.** The map editor, geometry and local API work with fixtures. Hosted editing and publication need deployment evidence.

**Accountable roles.** Editor and API maintainers own revisions, artwork and public rendering. The hosting operator owns database, object storage, identity and backups.

**Prepare before starting.** Use two authorised editors, one anonymous reader, original sample artwork, disposable PostgreSQL and a staging environment matching the intended identity, bucket and deployment topology.

## Remaining audit items

| Audited workflow | Open work recorded in the audit | Steps |
| --- | --- | --- |
| Edit a map | Verify drawing, revision conflicts and recovery in the browser with two authorised editors. | 1, 2, 3 |
| Save and reload | Qualify migrations, durable artwork, reload after restart and restore on the actual target. The packaged integration patch and public per-map delivery have their own release gates. | 1, 2, 3, 5 |
| Operate the editor | Capture authenticated browser edit, publish and public readback on the intended deployment. | 3, 4, 5 |

## Implementation sequence

### 1. Reproduce the existing durable baseline

Run API, frontend and geometry checks with the PostgreSQL URL explicitly set. Apply the checked-in migrations to an empty database and to a copy of the previous supported schema. Verify service roles, owners, map keys, artwork and draft/public revision boundaries.

**Acceptance.** All ten opt-in durability tests execute. Both database paths return the same rights and revision states, and a public reader cannot read an unpublished draft.

### 2. Qualify concurrent editing in the browser

Open a disposable project in two browser sessions. Draw and revise geometry, upload original art, save concurrently, resolve a stale revision and reopen after a refresh. Reconnect a client after a lost save acknowledgement.

**Acceptance.** The browser reports the conflict or authoritative revision, keeps the latest valid edits and avoids duplicate assets or an overwritten second editor’s revision.

### 3. Provision and exercise the candidate environment

Follow the documented preflight for the intended host, provision isolated backing services, apply migrations and configure the actual OAuth callback, CORS and storage policies. Run a signed-in edit and inspect the asset and revision after restarting the API/worker.

**Acceptance.** A new session reloads the exact persisted artwork and revision from the deployed stack. The operator can identify which migration and image served it.

### 4. Qualify public delivery as a separate release

Inspect the optional host integration patch against the consumer’s current entry points and tests. Publish one candidate map deliberately, read it anonymously, then edit a later draft without publishing. Test retracting or replacing the public revision.

**Acceptance.** The public URL returns the explicitly published revision and approved assets. A subsequent draft stays private. Keep public delivery disabled anywhere the host patch has not been accepted.

### 5. Restore and sign off

Back up map rows and artwork, restore them to a fresh target and compare revision IDs, geometry and asset digests. Review the authenticated and public browser checks with the operating team.

**Acceptance.** The operator can restore one known map, republish it and remove the disposable staging resources. The release record lists each enabled delivery surface.

## Verification

- Exercise API and migrations with a disposable database configured. `python -m pytest -q tests/test_core.py tests/test_http.py tests/test_database.py`.
- Run shared geometry contracts. `node shared/tests/run-tests.mjs`.
- Verify editor state transitions. `npm --prefix frontend test`.

## Recovery and handoff

Keep the previous public revision published until the replacement passes anonymous readback. A failed host rollout can be reverted independently of private editor data. Restore both metadata and artwork before reopening the editor.

## Source and test references

- [tests/test_core.py](https://github.com/splitintech/neighborhood-map-studio/blob/8e26f1c813a9d58039ebd85346b616562da1dffe/tests/test_core.py)
- [tests/test_http.py](https://github.com/splitintech/neighborhood-map-studio/blob/8e26f1c813a9d58039ebd85346b616562da1dffe/tests/test_http.py)
- [tests/test_database.py](https://github.com/splitintech/neighborhood-map-studio/blob/8e26f1c813a9d58039ebd85346b616562da1dffe/tests/test_database.py)
- [docs/operations.md](https://github.com/splitintech/neighborhood-map-studio/blob/8e26f1c813a9d58039ebd85346b616562da1dffe/docs/operations.md)
- [docs/daytona-readiness-verification.md](https://github.com/splitintech/neighborhood-map-studio/blob/8e26f1c813a9d58039ebd85346b616562da1dffe/docs/daytona-readiness-verification.md)

## Implementation and verification record

| Step | Evidence | Release gate |
| --- | --- | --- |
| 1. Durable baseline | All 10 database tests ran on fresh PostgreSQL 17.11 as part of 138 passing Python tests. The upgrade rehearsal created draft and published data on migrations 001–002, applied 003, and checked the same owner access, revision and published identifier. The anonymous role could read neither the draft table nor the per-map projection before opt-in. | The database operator must run the catalog preflight and apply migrations to the designated Supabase project. |
| 2. Browser concurrency and recovery | The built React and Leaflet editor now reads back the authoritative draft after an ambiguous save, retains newer local edits and stops automatic saves when a different revision wins. Editors can download their local copy, open the latest server draft or retry the editing lease. The durable Chromium test uses separate authorized owner sessions against FastAPI, PostgreSQL and PostgREST. | The standalone authentication contract is owner-only. Production support for distinct editor accounts needs a product decision and a different authorization contract. |
| 3. Candidate environment | The readiness workflow builds the release container and runs the editor on disposable GitHub Actions backing services. The same rehearsal can run locally against PostgreSQL and PostgREST with dedicated on-disk artwork buckets and persisted test sessions. | The Daytona operator must provide the target and run the HTTPS callback with the authorized GitHub account. The Supabase operator must verify live buckets, RLS, allowed origins and service credentials. |
| 4. Public delivery | The standalone manifest and direct PostgREST projection now require the same per-map opt-in. The standalone endpoint also requires its application flag, and its responses prohibit manifest caching so retraction is observed on the next read. The packaged adapter's seven tests pass. SplitIn main `1acb3bc045445b8b88c566311b1a207a504fcf05` has changed three of the patch's pinned files, and the optional host adapter paths are absent. | The SplitIn host maintainer must reconcile and accept the patch for the two consuming blog entry points and shared discovery map, then run staging browser checks. Keep both public manifests off at the actual target pending that acceptance. Content-addressed WebP files copied by an explicit publish are retained for version history. Clearing the per-map flag retracts the manifest. |
| 5. Restore | The rehearsal creates a fresh database, applies the schema, restores a data-only PostgreSQL dump and independently restores both artwork buckets. The browser checks published and private revision contents, asset identity, derivative digest and a subsequent republish. | The hosting operator must sign off on provider backup retention, the target restore, OAuth and each enabled surface. Release approval remains pending. |

### Re-run the disposable release rehearsal

The full rehearsal passed locally against PostgreSQL 17.11 and in the Linux release container against PostgreSQL 16, with matching backup utilities. After restoring a data-only dump and both artwork buckets into a fresh database, it read back both revisions, compared three stored object digests, then republished the restored draft. [Hosted release-container run](https://github.com/splitintech/neighborhood-map-studio/actions/runs/52882758659/job/163715268030)

Chromium also ran the actual public adapter and Leaflet on a disposable San Francisco Mission guide page. With the host switch off, the adapter issued zero projection requests. With it on, the anonymous database role returned the published revision and the browser decoded the expected content-addressed WebP. Retraction removed the overlay on a new visit. The same consumer read the restored and republished versions. The production guide and category pages still require the consumer integration and operating-team acceptance described in step 4.

Build the frontend, install Chromium for the pinned Playwright release, and put PostgreSQL client tools and PostgREST 18.0 on `PATH`. With Python development dependencies installed, point `MAP_STUDIO_TEST_DATABASE_URL` at a **disposable loopback** PostgreSQL database using an account that can create test databases and roles. Then run `python scripts/qualify-durable-editor.py`. The rehearsal creates and drops three databases and removes its temporary buckets. GitHub Actions sets `MAP_STUDIO_TEST_IMAGE=neighborhood-map-studio:test` to exercise the built image.

The rehearsal uses fixture owner sessions and a local implementation of the Supabase Storage HTTP contract backed by files. The hosted job uses PostgreSQL, PostgREST and Chromium with this same storage fixture. Production GitHub OAuth and managed Supabase Storage policies require the deployment's own acceptance evidence.
