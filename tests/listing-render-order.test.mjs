import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const home = fs.readFileSync("index.html", "utf8");
const market = fs.readFileSync("marketplace/index.html", "utf8");
const homeScript = [...home.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)][0]?.[1] || "";
const marketScript = [...market.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)][0]?.[1] || "";

test("homepage renders latest listings without waiting for catalogs", () => {
  assert.match(homeScript, /const latestPromise=sb\.from\("listings"\)/);
  assert.match(homeScript, /const catsPromise=sb\.from\("categories"\)/);
  assert.match(homeScript, /const brandsPromise=sb\.from\("vehicle_brands"\)/);
  assert.ok(homeScript.indexOf('await cards(latest.data||[],"latest")') < homeScript.indexOf("const [catsResult,brandsResult]"));
});

test("homepage initializes province names before rendering listing cards", () => {
  const mapAt = homeScript.indexOf("let homeProvinceNames=new Map()");
  const loaderAt = homeScript.indexOf("async function loadHomeProvinceNames()");
  const readyAt = homeScript.indexOf("const provinceNamesReady=loadHomeProvinceNames()");
  const initAt = homeScript.indexOf("async function init()");
  const cardsAt = homeScript.indexOf('await cards(latest.data||[],"latest")');
  assert.ok(mapAt >= 0 && mapAt < loaderAt, "province map must be initialized before its loader");
  assert.ok(loaderAt >= 0 && loaderAt < readyAt, "province loader must be defined before its promise starts");
  assert.ok(readyAt >= 0 && readyAt < initAt, "province names promise must be initialized before init starts");
  assert.ok(mapAt < cardsAt, "province map must exist before listing cards render");
});

test("homepage category and brand failures are isolated", () => {
  assert.match(homeScript, /catsPromise\.then\(result=>\(\{result\}\)\)\.catch\(error=>\(\{error\}\)\)/);
  assert.match(homeScript, /brandsPromise\.then\(result=>\(\{result\}\)\)\.catch\(error=>\(\{error\}\)\)/);
  assert.match(homeScript, /Ana sayfa kategorileri yüklenemedi/);
  assert.match(homeScript, /Ana sayfa markaları yüklenemedi/);
  assert.match(homeScript, /Kategori vitrin ilanları yüklenemedi/);
});

test("vehicle brands page uses the configured public Supabase endpoint", () => {
  const brandsPage = fs.readFileSync("marketplace/markalar.html", "utf8");
  assert.match(brandsPage, /https:\/\/ugqsazhpfnqiqonhvkcb\.supabase\.co/);
  assert.doesNotMatch(brandsPage, /SUPABASE_PROJECT_URL_BURAYA|SUPABASE_ANON_KEY_BURAYA/);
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
