import assert from "node:assert/strict";
import {mkdirSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const {chromium}=require("playwright");

const base=process.env.APP_URL||"http://127.0.0.1:4173/";
const browser=await chromium.launch({headless:true,executablePath:chromium.executablePath(),args:["--disable-dev-shm-usage"]});
const context=await browser.newContext({viewport:{width:390,height:844}});
const page=await context.newPage();
const errors=[];
page.on("pageerror",error=>errors.push(error.message));

await page.route("https://unpkg.com/**",route=>route.abort());
const overpassFixture={elements:[{
  type:"node",id:99001,lat:-37.798,lon:144.978,tags:{name:"E2E Community Shop",shop:"charity","addr:housenumber":"12","addr:street":"Smith Street","addr:suburb":"Fitzroy","addr:postcode":"3065",opening_hours:"Mo-Sa 10:00-17:00",website:"https://example.org/shop",wheelchair:"yes"}
}]};
await page.route("https://overpass-api.de/**",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(overpassFixture)}));
await page.route("https://overpass.kumi.systems/**",route=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({elements:[]})}));
const search=async text=>{
  await page.locator("#filterBtn").click();
  await page.locator("#placeSearch").fill(text);
  await page.locator("#showResultsBtn").click();
};
const menu=async id=>{await page.locator("#menuBtn").click();await page.locator(id).click();};
const openCard=async name=>{await search(name);await page.locator("article.place-card").first().click();};
let geocodeCall=0;
const lookups=[];
for(const outcome of ["requestfinished","requestfailed"])context.on(outcome,request=>{if(request.url().includes("nominatim"))lookups.push([outcome,request.serviceWorker()?"service worker":"page",request.failure()?.errorText]);});
await page.route("https://nominatim.openstreetmap.org/**",route=>{
  geocodeCall+=1;const lat=-37.800-geocodeCall*.002,lon=144.900+geocodeCall*.002;
  return route.fulfill({status:200,contentType:"application/json",body:JSON.stringify([{lat:String(lat),lon:String(lon),display_name:"Test location, Victoria"}])});
});

try{
  await page.goto(base,{waitUntil:"domcontentloaded"});
  await page.getByRole("button",{name:"Browse without location"}).click();
  await page.waitForSelector("article.place-card");
  // The first shop, and more after it, must be visible without scrolling.
  assert(await page.locator(".place-card").evaluateAll(cards=>cards.filter(c=>c.getBoundingClientRect().bottom<=innerHeight).length)>=4,"Shops must be on the first phone screen");
  await page.getByRole("button",{name:"Map",exact:true}).click();
  assert.equal(await page.locator(".map-fallback").count(),1,"List fallback should survive a missing map library");
  // The way back to the list, and to the map, must survive a reload.
  await page.reload({waitUntil:"domcontentloaded"});
  assert.equal(await page.locator("#map").isVisible(),true);
  await page.getByRole("button",{name:"List",exact:true}).click();
  assert.equal(await page.locator("#map").isVisible(),false);
  assert.equal(await page.getByRole("button",{name:"Map",exact:true}).isVisible(),true);
  await page.waitForFunction(()=>document.querySelector("#dataFreshness")?.textContent.toLowerCase().includes("updated today"));

  await search("E2E Community Shop");
  assert.equal(await page.locator("article.place-card").count(),1);
  assert.match(await page.locator(".place-facts").innerText(),/Hours listed · Access info/);
  await page.locator("article.place-card").click();
  assert.match(await page.locator("#modalBody").innerText(),/OpenStreetMap/i);
  await page.locator('[data-detail-status="want"]').click();
  assert.equal(await page.locator('[data-detail-status="want"]').getAttribute("aria-pressed"),"true");
  await page.getByText("Mo-Sa 10:00-17:00").waitFor();
  assert.equal(await page.getByRole("link",{name:"Website"}).getAttribute("href"),"https://example.org/shop");
  assert.match(await page.locator("#modalBody").innerText(),/Wheelchair accessible/);
  await page.locator("#detailReview").click();
  await page.locator("#reviewNotes").fill("Great windows and a good book shelf");
  await page.locator("#saveReview").click();

  assert.match(await page.locator(".place-mine").innerText(),/Want to go · Notes saved/);
  await page.locator(".fav").click();
  assert.equal(await page.locator("#modal").evaluate(m=>m.open),false,"The heart must not open the shop");
  assert.equal(await page.locator(".fav").getAttribute("aria-pressed"),"true");
  await page.locator("#clearFiltersBtn").click();
  await page.locator("#filterBtn").click();
  await page.locator('[data-detail="hours"]').click();
  assert.equal(await page.locator("article.place-card").count(),1,"Hours filter should retain the mapped listing with hours");
  await page.locator("#showResultsBtn").click();
  assert.match(await page.locator("#filterBtn").innerText(),/· 1$/,"An active filter must show on the main page");
  await page.locator("#clearFiltersBtn").click();

  const addShop=async(name,street)=>{
    await menu("#addShopBtn");
    await page.locator("#manualName").fill(name);
    await page.locator("#manualStreet").fill(street);
    await page.locator("#manualSuburb").fill("Footscray");
    await page.locator("#manualPostcode").fill("3011");
    await page.locator("#manualWebsite").fill("https://example.com/");
    await page.locator("#saveManualShop").click();
    // Background listing refreshes may legitimately replace the transient
    // scope-status message immediately after geocoding. Assert the durable
    // outcome instead: the saved manual shop has finite mapped coordinates.
    await page.waitForFunction(shopName=>{
      const state=JSON.parse(localStorage.getItem("op-shop-hop-v1")||"null");
      if(!state?.profiles)return false;
      return Object.values(state.profiles).some(profile=>(profile.manualShops||[]).some(shop=>shop.name===shopName&&Number.isFinite(shop.lat)&&Number.isFinite(shop.lon)));
    },name);
  };
  await addShop("E2E Treasure One","10 Test Street");
  await addShop("E2E Treasure Two","20 Test Street");

  // A half-written review survives a stray tap outside the window and a reload.
  await openCard("E2E Treasure One");
  await page.getByRole("button",{name:"Rate / note"}).click();
  await page.locator('[data-rate="vibe"][data-value="8"]').click();
  await page.locator("#reviewNotes").fill("Half-written thought");
  await page.mouse.click(2,2);
  assert.equal(await page.locator("#modal").evaluate(m=>m.open),false);
  await page.reload({waitUntil:"domcontentloaded"});
  await openCard("E2E Treasure One");
  await page.getByRole("button",{name:"Rate / note"}).click();
  await page.locator("#draftNote").waitFor();
  assert.equal(await page.locator("#reviewNotes").inputValue(),"Half-written thought");
  assert.equal(await page.locator('[data-rate="vibe"].current').innerText(),"8");
  await page.locator("#discardDraft").click();
  assert.equal(await page.locator("#reviewNotes").inputValue(),"");
  assert.equal(await page.locator("#draftNote").count(),0);
  await page.locator("#modalClose").click();

  const addToHop=async name=>{
    await openCard(name);
    await page.getByRole("button",{name:"＋ Add to hop"}).click();
    await page.locator("#modalClose").click();
  };
  await addToHop("E2E Treasure One");
  await addToHop("E2E Treasure Two");
  await page.locator("#clearFiltersBtn").click();
  assert.equal(await page.locator("#routeCount").innerText(),"2");
  assert.equal(await page.locator("#planRouteBtn").isEnabled(),true);

  await page.reload({waitUntil:"domcontentloaded"});
  await page.waitForFunction(()=>document.querySelector("#routeCount")?.textContent==="2");
  await page.locator("#planRouteBtn").click();
  await page.getByText("A very good day out.").waitFor();
  assert.equal(await page.getByRole("link",{name:"Walk this hop"}).count(),1);
  assert.equal(await page.getByRole("link",{name:"Drive this hop"}).count(),1);
  assert.equal(await page.getByRole("link",{name:"Transit to first stop"}).count(),1);
  page.once("dialog",dialog=>dialog.accept("Saturday treasure loop"));
  await page.locator("#saveHop").click();
  await page.locator("#modalClose").click();
  assert.equal(await page.locator("#savedHopCount").innerText(),"1");

  await page.locator("#clearRouteBtn").click();
  await page.locator("#savedHopsBtn").click();
  await page.getByText("Saturday treasure loop",{exact:true}).waitFor();
  await page.getByRole("button",{name:"Load",exact:true}).click();
  assert.equal(await page.locator("#routeCount").innerText(),"2");

  // A separate profile must neither inherit additions nor lose its own additions on switch.
  page.once("dialog",dialog=>dialog.accept("Second hopper"));
  await menu("#newProfileBtn");
  await page.locator("#menuSheet [data-close-sheet]").click();
  await search("E2E Treasure One");
  assert.equal(await page.locator("article.place-card").count(),0);
  await addShop("E2E Second Profile","30 Test Street");
  const ids=await page.locator("#profileSelect option").evaluateAll(options=>options.map(o=>o.value));
  await page.locator("#menuBtn").click();
  await page.locator("#profileSelect").selectOption(ids[0]);
  await page.locator("#menuSheet [data-close-sheet]").click();
  await search("E2E Second Profile");
  assert.equal(await page.locator("article.place-card").count(),0);
  await search("E2E Treasure One");
  assert.equal(await page.locator("article.place-card").count(),1);

  // Reject malformed imports without changing the current profile or reloading.
  await menu("#backupBtn");
  await page.locator("#importData").setInputFiles({name:"invalid.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify({profiles:{},activeProfileId:"missing"}))});
  await page.getByText("That backup file does not look valid",{exact:true}).waitFor();
  await page.locator("#modalClose").click();

  // Layer controls work with the keyboard, not just a pointer.
  await page.locator('[data-layer="books"] input').focus();
  await page.keyboard.press("Space");
  assert.equal(await page.locator('[data-layer="books"] input').isChecked(),true);
  await page.keyboard.press("Space");
  assert.equal(await page.locator('[data-layer="books"] input').isChecked(),false);

  mkdirSync("test-results",{recursive:true});
  for(const width of [320,390,768,1280]){
    await page.setViewportSize({width,height:844});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),`No horizontal overflow at ${width}px`);
    await page.screenshot({path:`test-results/list-${width}.png`,fullPage:true});
  }
  await page.setViewportSize({width:390,height:844});
  await page.getByRole("button",{name:"Map",exact:true}).click();

  await page.reload({waitUntil:"domcontentloaded"});
  await search("E2E Treasure One");
  await page.getByText("E2E Treasure One",{exact:true}).waitFor();
  assert.equal(await page.locator("#savedHopCount").innerText(),"1","Saved hops should survive reload");

  await page.evaluate(()=>navigator.serviceWorker.ready);
  await page.reload({waitUntil:"domcontentloaded"});
  await context.setOffline(true);
  await page.reload({waitUntil:"domcontentloaded"});
  await page.getByText("E2E Treasure One",{exact:true}).waitFor();
  assert.equal(await page.locator(".map-fallback").count(),1,"Offline app shell should retain usable list mode");
  assert.deepEqual(errors,[],`Unexpected page errors: ${errors.join(" | ")}`);
  console.log("V2.4 browser checks passed: first screen, list/map switch, details, review drafts, hop recovery, filters, mapped additions, saved hops, persistence and offline shell.");
}catch(error){
  // Say what the page was doing, so a failure seen only on GitHub can be explained.
  mkdirSync("test-results",{recursive:true});
  await page.screenshot({path:"test-results/e2e-failure.png"}).catch(()=>{});
  console.log("Page state:",JSON.stringify(await page.evaluate(()=>({
    status:document.querySelector("#scopeStatus")?.textContent,toast:document.querySelector("#toast")?.textContent,
    openDialogs:[...document.querySelectorAll("dialog[open]")].map(d=>[d.id,...[...d.querySelectorAll("input")].map(i=>i.value)]),
    controlled:!!navigator.serviceWorker.controller,
    shops:Object.values(JSON.parse(localStorage.getItem("op-shop-hop-v1")||"{}").profiles||{}).map(p=>[p.name,(p.manualShops||[]).map(s=>[s.name,s.address,s.lat])])
  })).catch(e=>e.message)));
  console.log("Address lookups:",JSON.stringify(lookups),"answered by the test:",geocodeCall,"page errors:",errors);
  throw error;
}finally{
  await browser.close();
}
