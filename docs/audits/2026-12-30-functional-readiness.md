# neighborhood-map-studio functional readiness audit

30 December 2026 · Reviewed `main` at [dcba232cc7](https://github.com/splitintech/neighborhood-map-studio/commit/dcba232cc726799b5e16037a6508d4bc0d85b6db).

**The map editor, geometry and local API work with fixtures. Hosted editing and publication need deployment evidence.**

The React/Leaflet editor talks to FastAPI. The backend owns map revisions, artwork and storage. A preview, a saved draft and a published map are separate states.

## User workflows and backend coverage

| Workflow | Evidence at this revision | Remaining boundary |
| --- | --- | --- |
| Edit a map | Web and shared geometry suites passed, including document- and shape-validation cases. They exercise the editing data model. | Verify drawing, revision conflicts and recovery in the browser with two authorised editors. |
| Save and reload | The initial API/storage run passed 19 checks and skipped 10 database cases without a database URL. On a fresh PostgreSQL 17 database, all 10 durable-storage cases then passed against the checked-in migrations. | Qualify migrations, durable artwork, reload after restart and restore on the actual target. The packaged integration patch and public per-map delivery have their own release gates. |
| Operate the editor | The repository includes a container definition, deployment tooling and a Daytona readiness record. | Capture authenticated browser edit, publish and public readback on the intended deployment. |

## Verification record

| Check | Entry point | Observed result |
| --- | --- | --- |
| api-storage | `python -m pytest -q tests/test_core.py tests/test_http.py tests/test_database.py` | Passed · 19 passed, 10 skipped, 1 warning |
| durable-postgres | `python -m pytest -q tests/test_database.py` | Passed · 10 passed |
| geometry | `node shared/tests/run-tests.mjs` | Passed · 11 pass, 0 fail, 0 skipped |
| web | `npm test` | Passed · 6 pass, 0 fail, 0 skipped |

GitHub reported **success** on the reviewed commit.

- [verify](https://github.com/splitintech/neighborhood-map-studio/actions/runs/51585373872/job/159437344493) — success.

## Distribution and hosted evidence

GitHub listed no published release for this repository at the time of review. The source revision is identified above.

The [public engineering page](https://www.splitin.net/engineering/open-internal-tools/neighborhood-map-studio) returned HTTP 200 with Vercel’s `react-request-ssr` response header and a heading in the original HTML. This checks the product page. The workflow results above describe the executable itself.

## Acceptance still open

Exercise a disposable PostgreSQL-backed project, upload original sample artwork, publish, restart, and compare the returned revision and asset.

## Reviewed source

- [tests/test_core.py](https://github.com/splitintech/neighborhood-map-studio/blob/dcba232cc726799b5e16037a6508d4bc0d85b6db/tests/test_core.py)
- [tests/test_http.py](https://github.com/splitintech/neighborhood-map-studio/blob/dcba232cc726799b5e16037a6508d4bc0d85b6db/tests/test_http.py)
- [tests/test_database.py](https://github.com/splitintech/neighborhood-map-studio/blob/dcba232cc726799b5e16037a6508d4bc0d85b6db/tests/test_database.py)
- [docs/operations.md](https://github.com/splitintech/neighborhood-map-studio/blob/dcba232cc726799b5e16037a6508d4bc0d85b6db/docs/operations.md)
- [docs/daytona-readiness-verification.md](https://github.com/splitintech/neighborhood-map-studio/blob/dcba232cc726799b5e16037a6508d4bc0d85b6db/docs/daytona-readiness-verification.md)
