import { test, expect } from "@playwright/test";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const appRoot=path.resolve(process.env.APP_ROOT||process.cwd());
const variant=process.env.VARIANT||"unknown";
let server;
const mockSupabase=`
export function createClient(){
 const listing={id:"listing-1",title:"Test Motor İlanı",listing_number:1234567,price_try:10000,part_type:"used",province:"06",district:"123",firm_id:"firm-1",slug:"test-motor-ilani",description:"Test",price_type:"fixed",engine_code:"D4FA",oem_number:"OEM-1",expires_at:"2099-01-01T00:00:00.000Z",published_at:"2026-12-05T10:00:00.000Z",category_id:1};
 const fixtures={categories:[{id:1,name:"Motor",slug:"motor"}],vehicle_brands:[{id:1,name:"Hyundai",slug:"hyundai"}],listings:[listing],public_firm_directory:[{id:"firm-1",name:"Test Firma",province:"06",district:"123"}],listing_images:[{listing_id:"listing-1",r2_object_key:"listings/test.webp",display_order:1}],featured_listings:[],listing_vehicle_compatibilities:[],vehicle_models:[]};
 class Query{
  constructor(table){this.table=table;}
  select(){return this;}eq(){return this;}neq(){return this;}gt(){return this;}gte(){return this;}lt(){return this;}lte(){return this;}order(){return this;}limit(){return this;}range(){return this;}in(){return this;}not(){return this;}is(){return this;}ilike(){return this;}or(){return this;}
  then(resolve,reject){const delay=["listing_images","public_firm_directory","listing_vehicle_compatibilities"].includes(this.table)?1800:0;return new Promise(done=>setTimeout(done,delay)).then(()=>({data:fixtures[this.table]||[],error:null})).then(resolve,reject);}
  maybeSingle(){return Promise.resolve({data:(fixtures[this.table]||[])[0]||null,error:null});}single(){return this.maybeSingle();}
 }
 return {from(table){return new Query(table);},rpc(name){return Promise.resolve({data:name==="search_marketplace_listings_vehicle"?[{listing_id:"listing-1",total_count:1}]:[],error:null});},storage:{from(){return {getPublicUrl(key){return {data:{publicUrl:"https://example.invalid/"+key}};}};}}};
}`;

test.beforeAll(async()=>{
 server=http.createServer((req,res)=>{
  const pathname=new URL(req.url,"http://localhost").pathname;
  const file=pathname.startsWith("/marketplace")?path.join(appRoot,"marketplace","index.html"):path.join(appRoot,"index.html");
  if(!fs.existsSync(file)){res.writeHead(404);res.end("Not found");return;}
  res.writeHead(200,{"content-type":"text/html; charset=utf-8"});res.end(fs.readFileSync(file));
 });
 await new Promise(resolve=>server.listen(4173,"127.0.0.1",resolve));
});
test.afterAll(async()=>{if(server)await new Promise(resolve=>server.close(resolve));});
async function prepare(page){
 await page.route("https://esm.sh/@supabase/supabase-js@2",route=>route.fulfill({status:200,contentType:"application/javascript",body:mockSupabase}));
 await page.route("https://raw.githubusercontent.com/volkansenturk/turkiye-iller-ilceler/master/il.json",async route=>{await new Promise(r=>setTimeout(r,3500));await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify([{type:"table",name:"il",data:[{id:6,name:"Ankara"}]}])});});
 await page.route("https://api.turkiyeapi.dev/v1/**",async route=>{await new Promise(r=>setTimeout(r,3500));const u=new URL(route.request().url());const body=u.pathname.endsWith("/provinces")?{data:[{id:6,name:"Ankara"}]}:{data:[{id:123,name:"Çankaya",provinceId:6}]};await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(body)});});
}
async function measure(page,url,selector,kind){
 await prepare(page);
 const start=Date.now();
 await page.goto(url,{waitUntil:"domcontentloaded"});
 await page.locator(selector).first().waitFor({state:"visible",timeout:10000});
 const cardMs=Date.now()-start;
 await expect(page.locator(selector).first()).toContainText("Test Motor İlanı");
 await page.waitForFunction(()=>{const cards=[...document.querySelectorAll(".item")];return cards.some(c=>c.innerText.includes("Test Firma")&&c.querySelector("img"));},{timeout:10000});
 const hydratedMs=Date.now()-start;
 console.log("COMPARE_RESULT "+JSON.stringify({variant,page:kind,cardMs,hydratedMs,metadataDelayMs:1800}));
}
test("homepage card and metadata timing",async({page})=>measure(page,"http://127.0.0.1:4173","#latest .item","homepage"));
test("marketplace card and metadata timing",async({page})=>measure(page,"http://127.0.0.1:4173/marketplace/","#results .item","marketplace"));
