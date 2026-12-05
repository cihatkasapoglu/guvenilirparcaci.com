import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
  const file = path.join(root, pathname === "/" ? "seller-panel/index.html" : pathname.slice(1));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404); res.end("Not found"); return;
  }
  res.writeHead(200, { "content-type": file.endsWith(".html") ? "text/html; charset=utf-8" : "text/plain; charset=utf-8" });
  fs.createReadStream(file).pipe(res);
});
await new Promise(resolve => server.listen(4173, "127.0.0.1", resolve));

const mockModule = String.raw`
export function createClient() {
  const params = new URLSearchParams(window.location.search);
  const scenario = params.get("case") || "active";
  const now = Date.now();
  const iso = ms => new Date(ms).toISOString();
  const memberships = {
    active: { id: "membership-active", firm_id: "firm-test", package_id: 1, status: "active", starts_at: iso(now - 86400000), ends_at: iso(now + 29*86400000) },
    pending: { id: "membership-pending", firm_id: "firm-test", package_id: 1, status: "pending", starts_at: null, ends_at: null },
    future: { id: "membership-future", firm_id: "firm-test", package_id: 1, status: "active", starts_at: iso(now + 2*86400000), ends_at: iso(now + 32*86400000) },
    missingStart: { id: "membership-missing-start", firm_id: "firm-test", package_id: 1, status: "active", starts_at: null, ends_at: iso(now + 29*86400000) },
    missingEnd: { id: "membership-missing-end", firm_id: "firm-test", package_id: 1, status: "active", starts_at: iso(now - 86400000), ends_at: null }
  };
  const membership = memberships[scenario] || memberships.active;
  function response(table, state, single) {
    const rows = {
      firms: [{ id:"firm-test", owner_user_id:"user-test", name:"Test Firma", contact_name:"Test Yetkili", phone:"05000000000", whatsapp:"05000000000", email:"test@example.com", province:"Ankara", district:"Çankaya", address:"Test adres", description:"" }],
      categories: [{id:1,name:"Motor",sort_order:1}],
      vehicle_brands: [{id:1,name:"Hyundai"}],
      subcategories: [{id:1,category_id:1,name:"Motor"}],
      packages: [{id:1,name:"500 İlan",listing_quota:500,price_try:949,duration_days:30}],
      site_settings: [{setting_value:{account_holder:"Test Hesap",iban:"TR000000000000000000000000"}}],
      vehicle_models: [{id:1,name:"Accent"}],
      listings: [],
      listing_views: [],
      listing_images: [],
      payment_notifications: [],
      memberships: [membership]
    };
    if (table === "memberships" && single) {
      const isCurrentQuery = state.filters.some(([k,v]) => k === "status" && v === "active") &&
        state.filters.some(([k]) => k === "starts_at") && state.filters.some(([k]) => k === "ends_at");
      if (isCurrentQuery) return {data: scenario === "active" ? membership : null, error:null};
      return {data: membership, error:null};
    }
    if (table === "listings" && state.selectArgs?.[1]?.count === "exact") return {count:3,error:null};
    if (table === "listing_refreshes") return {count:2,error:null};
    const data = rows[table] || [];
    if (single) return {data:data[0] || null,error:null};
    return {data,error:null};
  }
  function builder(table) {
    const state = {filters:[], selectArgs:null};
    const api = new Proxy({}, { get(_target, prop) {
      if (prop === "then") return (resolve, reject) => Promise.resolve(response(table,state,false)).then(resolve,reject);
      if (prop === "maybeSingle") return () => Promise.resolve(response(table,state,true));
      if (prop === "select") return (...args) => { state.selectArgs=args; return api; };
      if (["eq","gt","gte","lt","lte","in","order","limit","is","neq"].includes(prop))
        return (...args) => { if (["eq","gt","gte","lt","lte","is","neq"].includes(prop)) state.filters.push([args[0],args[1],prop]); return api; };
      return () => api;
    }});
    return api;
  }
  const session = {access_token:"mock-access-token", user:{id:"user-test",email:"test@example.com",email_confirmed_at:new Date().toISOString()}};
  return {
    auth: {
      getSession: async()=>({data:{session},error:null}),
      getUser: async()=>({data:{user:session.user},error:null}),
      signOut: async()=>({error:null}),
      onAuthStateChange: ()=>({data:{subscription:{unsubscribe(){}}}})
    },
    from: builder,

  };
}`;

const browser = await chromium.launch({ headless:true, args:["--no-sandbox"] });
try {
  for (const scenario of ["active","pending","future","missingStart","missingEnd"]) {
    const page = await browser.newPage();
    const errors = [];
    const browserLogs = [];
    page.on("console", m => { if (m.type() === "error") browserLogs.push(m.text()); });
    page.on("requestfailed", req => browserLogs.push("REQUEST FAILED "+req.url()+" "+req.failure()?.errorText));
    page.on("pageerror", e => errors.push(e.message));
    await page.route("https://esm.sh/@supabase/supabase-js@2", route => route.fulfill({status:200,contentType:"application/javascript",body:mockModule}));
    await page.route("https://ugqsazhpfnqiqonhvkcb.supabase.co/functions/v1/**", route => route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({success:true})}));
    await page.goto("http://127.0.0.1:4173/?case="+scenario);
    try { await page.waitForFunction(() => document.querySelector("#app") && !document.querySelector("#app").classList.contains("hidden") && document.querySelector("#activeCount")?.textContent === "3", null, {timeout:15000}); } catch (error) { const state = await page.evaluate(() => ({message:document.querySelector("#message")?.textContent, login:document.querySelector("#login")?.textContent?.slice(0,400), appVisible:!document.querySelector("#app")?.classList.contains("hidden"), active:document.querySelector("#activeCount")?.textContent})); throw new Error("Panel yüklenemedi: "+JSON.stringify({state,errors,browserLogs})+" | "+error.message); }
    const actual = await page.evaluate(() => ({
      count:document.querySelector("#activeCount").textContent,
      quota:document.querySelector("#quotaText").textContent,
      status:document.querySelector("#membershipStatus").textContent,
      firm:document.querySelector("#firmName").value
    }));
    const expected = scenario === "active"
      ? {quota:"3 / 500 aktif ilan kotası",status:"Aktif"}
      : scenario === "pending"
        ? {quota:"Üyelik onayı bekleniyor",status:"Onay bekliyor"}
        : scenario === "future"
        ? {quota:"Üyelik başlangıcı bekleniyor",status:"Başlamadı"}
        : {quota:"Aktif paket bulunamadı",status:"Pasif"};
    if (actual.count !== "3" || actual.quota !== expected.quota || actual.status !== expected.status || actual.firm !== "Test Firma") {
      throw new Error(scenario+" senaryosu başarısız: "+JSON.stringify({actual,expected,errors}));
    }
    if (errors.length) throw new Error(scenario+" senaryosunda tarayıcı hatası: "+errors.join(" | "));
    console.log("PASS "+scenario+": "+JSON.stringify(actual));
    await page.close();
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
