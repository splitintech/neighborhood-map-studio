import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const require = createRequire(import.meta.url);
const host = "https://guide.example.test";
const project = "https://rehearsal.supabase.co";
const entry = fileURLToPath(new URL("../../integrations/public-layers.ts", import.meta.url));
let bundle;

export async function checkPublicMap(context, storage, mapKey, expectedDigest) {
  const page = await context.newPage();
  const path = `/blog/guides/${mapKey}/places/`;
  const reads = [];
  try {
    await page.route(host + path, (route) => route.fulfill({
      contentType: "text/html",
      body: '<!doctype html><html><body><div id="map" style="height:500px"></div></body></html>',
    }));
    // Both browser origins are local routes. The requests still reach the real
    // anonymous PostgREST role and the file-backed public Storage endpoint.
    await page.route(project + "/**", async (route) => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      const cors = { "access-control-allow-origin": host,
        "access-control-allow-headers": "authorization, apikey, content-type",
        "access-control-allow-methods": "GET, POST, OPTIONS" };
      if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
      reads.push({ pathname, method: request.method() });
      const response = await context.request.fetch(new URL(pathname, storage).href, {
        method: request.method(), headers: request.headers(), data: request.postDataBuffer() ?? undefined,
      });
      await route.fulfill({ response, headers: { ...response.headers(), ...cors } });
    });
    await page.goto(host + path);
    await page.addStyleTag({ path: require.resolve("leaflet/dist/leaflet.css") });
    await page.addScriptTag({ path: require.resolve("leaflet/dist/leaflet.js") });
    bundle ??= build({ entryPoints: [entry], bundle: true, write: false, format: "iife", globalName: "publicLayers" });
    await page.addScriptTag({ content: (await bundle).outputFiles[0].text });
    const key = await page.evaluate(() => window.publicLayers.resolvePublicPilotMapKey({
      city: "sanFrancisco", pathname: location.pathname,
    }));
    assert.equal(key, mapKey);
    assert.equal(reads.length, 0);
    const mounted = await page.evaluate(async ({ key, project, anon }) => {
      const map = window.L.map("map").setView([37.76, -122.42], 14);
      const options = { mapKey: key, supabaseOrigin: project, publicAnonKey: anon, L: window.L, map,
        businesses: [], setBusinessSuppressed() {}, selectBusiness() {} };
      if (await window.publicLayers.attachPublishedLayers({ ...options, enabled: false })) {
        throw new Error("Disabled host mounted a published layer");
      }
      return Boolean(await window.publicLayers.attachPublishedLayers({ ...options, enabled: true }));
    }, { key, project, anon: process.env.MAP_STUDIO_TEST_ANON_KEY });
    assert.equal(mounted, Boolean(expectedDigest));
    const rpc = "/rest/v1/rpc/map_studio_delivery_manifest";
    assert.deepEqual(reads.filter(({ pathname }) => pathname === rpc), [{ pathname: rpc, method: "POST" }]);
    const artwork = page.locator(".studio-marker--artwork img");
    if (expectedDigest) {
      await artwork.waitFor({ state: "attached" });
      await artwork.evaluate((image) => image.decode());
      assert.ok(await artwork.evaluate((image) => image.naturalWidth > 0));
      const file = `/storage/v1/object/public/map-studio-published/${expectedDigest}.webp`;
      assert.equal(await artwork.getAttribute("src"), project + file);
      assert.deepEqual(reads.filter(({ pathname }) => pathname !== rpc), [{ pathname: file, method: "GET" }]);
    } else {
      assert.equal(await artwork.count(), 0);
      assert.equal(reads.length, 1);
    }
  } finally {
    await page.close();
  }
}
