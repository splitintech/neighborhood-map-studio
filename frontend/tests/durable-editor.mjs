import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { chromium } from "playwright";
import { checkPublicMap } from "./public-host.mjs";

const stage = process.argv[2];
const { MAP_STUDIO_TEST_BASE_URL: base, MAP_STUDIO_TEST_STORAGE_URL: storage,
  MAP_STUDIO_TEST_SESSIONS: cookies, MAP_STUDIO_TEST_RECEIPT: receiptPath } = process.env;
const key = process.env.MAP_STUDIO_TEST_MAP_KEY;
const project = `${base}/api/bff/map-studio/projects/${key}`;
const publicUrl = `${base}/api/public/map-studio/${key}`;
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const browser = await chromium.launch();
const options = { viewport: { width: 1440, height: 900 }, acceptDownloads: true };
const timeout = { timeout: 10_000 };

async function editor(token) {
  const context = await browser.newContext(options);
  await context.addCookies([{ name: "map-studio-session", value: token, url: base, httpOnly: true, sameSite: "Lax" }]);
  await context.route("https://*.tile.openstreetmap.org/**", (route) => route.abort());
  const page = await context.newPage();
  let clientId;
  page.on("request", (request) => {
    if (request.url() === `${project}/lease`) clientId = request.postDataJSON().clientId;
  });
  const leaseResult = page.waitForResponse((response) => response.url() === `${project}/lease`, timeout);
  await page.goto(`${base}/map-studio/?project=${key}`);
  await button(page, "Enable map tiles").click(timeout);
  await page.locator(".leaflet-container").waitFor(timeout);
  assert.ok([200, 409].includes((await leaseResult).status()));
  const session = await context.request.get(`${base}/api/auth/session`);
  assert.equal(session.status(), 200);
  const identity = await session.json();
  assert.equal(identity.authenticated, true);
  return {
    page, context, identity,
    release: async () => {
      assert.ok(clientId);
      const response = await context.request.post(`${project}/lease/release`, {
        headers: { Origin: base, "X-CSRF-Token": identity.csrfToken }, data: { clientId },
      });
      assert.equal(response.status(), 200);
    },
  };
}

async function draft(context) {
  const result = await context.request.get(project);
  assert.equal(result.status(), 200);
  return (await result.json()).draft;
}

function button(page, name) {
  return page.getByRole("button", { name, exact: true });
}

async function save(page) {
  if (await button(page, "Save").isEnabled()) await button(page, "Save").click(timeout);
  await page.getByText("All changes saved", { exact: true }).waitFor(timeout);
}

async function delivery(context) {
  const response = await context.request.post(`${storage}/rest/v1/rpc/map_studio_delivery_manifest`, {
    data: { p_map_key: key },
  });
  assert.equal(response.status(), 200);
  return response.json();
}

async function readPublic(context, expected, revision = expected.published) {
  const page = await context.newPage();
  const response = await page.goto(publicUrl);
  assert.equal(response.status(), 200);
  assert.equal(response.headers()["cache-control"], "no-store");
  const { versionId, document, assets } = await response.json();
  assert.equal(versionId, expected.versionId);
  assert.deepEqual(document, revision.document);
  assert.equal(assets.length, 1);
  assert.equal(assets[0].id, expected.assetId);
  const derivative = await page.goto(assets[0].url);
  assert.equal(derivative.status(), 200);
  assert.equal(new URL(assets[0].url).origin, storage);
  assert.equal(digest(await derivative.body()), expected.digest);
  const projection = await delivery(context);
  assert.equal(projection.versionId, expected.versionId);
  assert.deepEqual(projection.document, document);
  assert.equal(projection.assets[0].publicPath, `${expected.digest}.webp`);
  await checkPublicMap(context, storage, key, expected.digest);
  assert.equal((await context.request.get(`${project}/assets/${expected.assetId}/content`)).status(), 401);
  await page.close();
}

async function edit(first, token, anonymous) {
  const a = first.page;
  const second = await editor(token);
  const b = second.page;
  assert.notEqual(first.identity.csrfToken, second.identity.csrfToken);
  assert.equal(first.identity.user.id, second.identity.user.id);
  await button(b, "Retry editing").waitFor(timeout);
  const initial = await draft(first.context);

  await button(a, "Draw point").click();
  const canvas = a.locator(".leaflet-container");
  const bounds = await canvas.boundingBox();
  await canvas.click({ position: { x: bounds.width * .65, y: bounds.height * .56 } });
  const shape = a.locator("#layer-name");
  await shape.fill("Original geometry");
  await a.locator("#latitude").fill("37.765");
  await a.locator('input[type="file"][accept^="image"]').setInputFiles({
    name: "qualification.svg", mimeType: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="48"><rect width="64" height="48" rx="8" fill="#084e63"/><circle cx="32" cy="24" r="12" fill="#f0ba5f"/></svg>'),
  });
  await button(a, "Place").click(timeout);
  await a.locator(".studio-marker--artwork").waitFor(timeout);
  await save(a);
  const firstSaved = await draft(first.context);
  assert.ok(firstSaved.revision > initial.revision);
  assert.equal(firstSaved.document.layers[0].geometry.coordinates[1], 37.765);

  // The second editor still holds the old revision when the lease changes hands.
  await first.release();
  await button(b, "Retry editing").click();
  await button(b, "Retry editing").waitFor({ state: "hidden", ...timeout });
  await button(b, "Sage theme").click();
  await button(a, "Paper theme").click();
  await Promise.all([button(a, "Save").click(timeout), button(b, "Save").click(timeout)]);
  await Promise.all([button(a, "Retry editing").waitFor(timeout), button(b, "Open latest draft").waitFor(timeout)]);
  assert.deepEqual(await draft(second.context), firstSaved);
  await first.context.close();
  const download = b.waitForEvent("download");
  await button(b, "Download local edits").click();
  const localFile = await download;
  assert.equal(JSON.parse(await readFile(await localFile.path(), "utf8")).theme, "sage");
  await button(b, "Open latest draft").click();
  const point = button(b, "Original geometry");
  await point.waitFor(timeout);
  await point.click();

  let lostAcknowledgements = 0;
  let resumed;
  await b.route(`${project}/draft`, async (route) => {
    const result = await route.fetch();
    assert.equal(result.status(), 200);
    resumed = await result.json();
    lostAcknowledgements += 1;
    await route.abort("failed");
  }, { times: 1 });
  await b.locator("#layer-name").fill("Published geometry");
  await save(b);
  const current = await draft(second.context);
  assert.equal(lostAcknowledgements, 1);
  assert.equal(current.revision, firstSaved.revision + 1);
  assert.deepEqual(resumed, current);
  const library = await (await second.context.request.get(`${project}/assets`)).json();
  assert.equal(library.assets.length, 1);
  const asset = library.assets[0];
  const artwork = await second.context.request.get(base + asset.url);
  assert.equal(artwork.status(), 200);

  await button(b, "Publish").click();
  await b.getByText("Version published.", { exact: true }).waitFor(timeout);
  const history = await (await second.context.request.get(`${project}/versions`)).json();
  assert.equal(history.versions.length, 1);
  assert.ok(history.publishedVersionId);
  assert.equal((await anonymous.request.get(publicUrl)).status(), 404);
  assert.equal(await delivery(anonymous), null);
  assert.equal((await anonymous.request.post(`${storage}/rest/v1/rpc/map_studio_get_project`, {
    data: { p_map_key: key, p_actor: first.identity.user.id },
  })).status(), 401);

  await b.locator("#layer-name").fill("Private later geometry");
  await save(b);
  const unpublished = await draft(second.context);
  assert.equal(unpublished.revision, current.revision + 1);
  assert.notDeepEqual(unpublished.document, current.document);
  await second.release();
  await b.reload();
  await button(b, "Private later geometry").waitFor(timeout);
  await b.locator(".studio-marker--artwork img").waitFor(timeout);
  await second.release();

  const receipt = { published: current, unpublished, versionId: history.publishedVersionId,
    assetId: asset.id, digest: digest(await artwork.body()) };
  await writeFile(receiptPath, JSON.stringify(receipt));
  console.log(`Two owner sessions: rejected overlapping stale saves; recovered one lost acknowledgement at revision ${current.revision}; retained one artwork asset.`);
}

try {
  const anonymous = await browser.newContext(options);
  assert.equal((await anonymous.request.get(project)).status(), 401);
  const unauthorized = await browser.newContext(options);
  await unauthorized.addCookies([{ name: "map-studio-session", value: "unrecognized".repeat(4), url: base }]);
  assert.equal((await unauthorized.request.get(project)).status(), 401);
  const [tokenA, tokenB] = JSON.parse(cookies);
  if (stage === "edit") {
    await edit(await editor(tokenA), tokenB, anonymous);
  } else {
    const expected = JSON.parse(await readFile(receiptPath, "utf8"));
    if (stage === "retract") {
      assert.equal((await anonymous.request.get(publicUrl)).status(), 404);
      assert.equal(await delivery(anonymous), null);
      await checkPublicMap(anonymous, storage, key, null);
      console.log("Per-map retraction removed both public manifests.");
    } else {
      const signedIn = await editor(tokenA);
      const { page, context } = signedIn;
      await button(page, "Private later geometry").waitFor(timeout);
      assert.deepEqual(await draft(context), expected.unpublished);
      const artwork = await context.request.get(`${project}/assets/${expected.assetId}/content`);
      assert.equal(artwork.status(), 200);
      assert.equal(digest(await artwork.body()), expected.digest);
      await readPublic(anonymous, expected);
      if (stage === "restore") {
        await button(page, "Publish").click();
        await page.getByText("Version published.", { exact: true }).waitFor(timeout);
        const history = await (await context.request.get(`${project}/versions`)).json();
        assert.notEqual(history.publishedVersionId, expected.versionId);
        assert.equal(history.versions.length, 2);
        await readPublic(anonymous, { ...expected, versionId: history.publishedVersionId }, expected.unpublished);
      }
      await signedIn.release();
      console.log(`${stage}: private revision ${expected.unpublished.revision}, published revision ${expected.published.revision}, and identical WebP bytes read back.`);
    }
  }
} finally {
  await browser.close();
}
