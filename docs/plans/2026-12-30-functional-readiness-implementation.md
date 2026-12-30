# neighborhood-map-studio implementation and acceptance plan

30 December 2026 · Proposed work · [Functional readiness audit](https://github.com/splitintech/neighborhood-map-studio/blob/8e26f1c813a9d58039ebd85346b616562da1dffe/docs/audits/2026-12-30-functional-readiness.md) · [Planning baseline](https://github.com/splitintech/neighborhood-map-studio/commit/8e26f1c813a9d58039ebd85346b616562da1dffe).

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
