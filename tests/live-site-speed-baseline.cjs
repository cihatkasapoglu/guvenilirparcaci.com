const { chromium } = require("playwright");
(async () => {
 const browser=await chromium.launch({headless:true});
 for(const [label,url] of [["Ana sayfa","https://guvenilirparcaci.com/"],["İlan arama","https://guvenilirparcaci.com/marketplace/"]]){
  const page=await browser.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
  try{
   const started=Date.now();const response=await page.goto(url,{waitUntil:"domcontentloaded",timeout:60000});
   await page.waitForTimeout(8000);
   const m=await page.evaluate(()=>{
    const n=performance.getEntriesByType("navigation")[0],p=Object.fromEntries(performance.getEntriesByType("paint").map(x=>[x.name,Math.round(x.startTime)])),r=performance.getEntriesByType("resource");
    const l=performance.getEntriesByType("largest-contentful-paint");
    return {responseStartMs:Math.round(n.responseStart),domContentLoadedMs:Math.round(n.domContentLoadedEventEnd),loadEventMs:Math.round(n.loadEventEnd),fcpMs:p["first-contentful-paint"]??null,lcpMs:l.length?Math.round(l[l.length-1].startTime):null,resourceCount:r.length,transferBytes:r.reduce((s,x)=>s+(x.transferSize||0),0),listingCards:document.querySelectorAll(".item").length};
   });
   console.log("LIVE_BASELINE "+JSON.stringify({page:label,status:response.status(),elapsedMs:Date.now()-started,...m,pageErrors:errors}));
  }catch(e){console.log("LIVE_BASELINE "+JSON.stringify({page:label,error:e.message,pageErrors:errors}));}
  await page.close();
 }
 await browser.close();
})();
