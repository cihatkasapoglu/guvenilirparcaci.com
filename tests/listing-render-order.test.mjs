import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const home = fs.readFileSync("index.html", "utf8");
const market = fs.readFileSync("marketplace/index.html", "utf8");
const homeScript = [...home.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)][0]?.[1] || "";
const marketScript = [...market.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)][0]?.[1] || "";

test("homepage requests latest listings independently and renders before catalog completion", () => {
  assert.match(homeScript, /const latestPromise=sb\.from\("listings"\)/);
  assert.match(homeScript, /const catsPromise=sb\.from\("categories"\)/);
  assert.match(homeScript, /const brandsPromise=sb\.from\("vehicle_brands"\)/);
  assert.ok(homeScript.indexOf('await cards(latest.data||[],"latest")') < homeScript.indexOf("await Promise.all([catsPromise,brandsPromise])"));
});

test("marketplace renders result cards before featured listing lookup", () => {
  const renderAt = marketScript.indexOf('$("results").innerHTML=data.map');
  const featuredAt = marketScript.indexOf('sb.from("featured_listings")');
  assert.ok(renderAt >= 0, "result cards must be rendered");
  assert.ok(featuredAt > renderAt, "featured listing lookup must start after initial card render");
  assert.doesNotMatch(marketScript.slice(0, renderAt), /from\("featured_listings"\)/);
  assert.match(marketScript, /const requestVersion=\+\+resultsRequestVersion/);
  assert.match(marketScript, /if\(requestVersion!==resultsRequestVersion\)return;/);
});
