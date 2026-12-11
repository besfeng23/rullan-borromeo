// Resilience checks run a real browser against synthetic intercepted API data.
// Evidence: encrypted on-device recovery, offline navigation, interrupted media,
// cross-tab revision conflict protection and final submission persistence.
// They do not assert hosted auth or physical microphone behavior.
import assert from "node:assert/strict";
import {chromium,webkit} from "playwright";
const engine=process.env.CALIBUGAN_QA_BROWSER||"chromium";
assert.ok(["chromium","webkit"].includes(engine));
const origin=new URL(process.env.CALIBUGAN_QA_ORIGIN||"http://127.0.0.1:4173").origin;
const token="B".repeat(43);
const browser=await ({chromium,webkit}[engine]).launch({headless:true});
const context=await browser.newContext({viewport:{width:390,height:844}});
const errors=[],store={name:"",answers:{},files:[],submitted:false,revision:0};
let offline=false,serverSaveCount=0,versionConflictCount=0;
try{
  await context.addInitScript(()=>{
    const bytes=new Uint8Array([0x1a,0x45,0xdf,0xa3,0x9f,0x42,0x86,0x81,0x01]);
    Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{
      getUserMedia:async()=>({getTracks:()=>[{stop(){}}]})}});
    class Recorder{
      static isTypeSupported(mime){return mime.startsWith("audio/webm");}
      constructor(){this.mimeType="audio/webm";this.state="inactive";}
      start(){this.state="recording";}
      stop(){this.state="inactive";this.ondataavailable?.({data:new Blob([bytes],{type:"audio/webm"})});this.onstop?.();}
    }
    Object.defineProperty(window,"MediaRecorder",{configurable:true,value:Recorder});
  });
  await context.route("**/api/discovery",async route=>{
    const b=route.request().postDataJSON();
    assert.equal(b.token,token);
    if(offline)return route.fulfill({status:503,contentType:"application/json",
      body:JSON.stringify({error:"Network unavailable for synthetic test"})});
    let result;
    if(b.op==="open")result={...structuredClone(store)};
    else if(b.op==="save"||b.op==="submit"){
      if(b.payload.expectedRevision!==store.revision){
        if(b.op==="save"&&b.payload.name===store.name&&
           JSON.stringify(b.payload.answers)===JSON.stringify(store.answers))
          result={saved:true,submitted:false,revision:store.revision};
        else{
          versionConflictCount++;
          return route.fulfill({status:409,contentType:"application/json",
            body:JSON.stringify({error:"Another saved version exists."})});
        }
      }else{
        if(b.payload.name!==store.name||JSON.stringify(b.payload.answers)!==JSON.stringify(store.answers)){
          store.revision++;store.name=b.payload.name;store.answers=structuredClone(b.payload.answers);
        }
        if(b.op==="submit")store.submitted=true;
        serverSaveCount++;result={saved:true,submitted:store.submitted,revision:store.revision};
      }
    }else if(b.op==="file.begin"){
      let file=store.files.find(x=>x.id===b.payload.id);
      if(!file){file={...b.payload,state:"uploading"};store.files.push(file);}
      result={id:b.payload.id,state:file.state};
    }else if(b.op==="file.part")result={received:true,index:b.payload.index};
    else if(b.op==="file.complete"){
      const file=store.files.find(x=>x.id===b.payload.id);assert.ok(file);
      file.state="ready";result={complete:true};
    }else if(b.op==="file.remove"){
      store.files=store.files.filter(x=>x.id!==b.payload.id);result={removed:true};
    }else throw Error("Unknown mocked operation "+b.op);
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({result})});
  });
  const newPage=async()=>{
    const page=await context.newPage();
    page.on("pageerror",e=>errors.push(e.message));
    page.on("dialog",d=>d.accept());
    await page.goto(origin+"/discovery.html#"+token);
    await page.waitForFunction(()=>!document.querySelector("#form").hidden ||
      !document.querySelector("#complete").hidden);
    return page;
  };
  let page=await newPage();
  await page.locator("#answer").fill("Saved first answer");
  await page.locator("#next").click();
  await page.getByText("Which three government transactions do you handle most often?").waitFor();
  assert.equal(store.answers["1"],"Saved first answer");
  assert.equal(store.revision,1);

  // The network disappears after typing but before a server save.
  offline=true;
  await page.locator("#answer").fill("Recover this second answer after sudden browser exit");
  await page.waitForFunction(()=>document.querySelector("#save-status").textContent.includes("Protected on this device"));
  const beforeCloseCache=await page.evaluate(async()=>{
    const request=indexedDB.open("calibugan-private-discovery-cache-v1",1);
    const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
    const tx=db.transaction("drafts","readonly");
    const records=await new Promise((resolve,reject)=>{
      const r=tx.objectStore("drafts").getAll();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
    });
    return records.some(r=>r.ciphertext instanceof ArrayBuffer &&
      !JSON.stringify(r).includes("Recover this second answer"));
  });
  assert.equal(beforeCloseCache,true,"device backup is encrypted, not plaintext");
  await page.close();
  page=await newPage();
  assert.equal(await page.locator("#form").isVisible(),true,"offline draft opens after closing browser tab");
  await page.locator("#back").click();
  await page.getByText("Which three government transactions do you handle most often?").waitFor();
  assert.equal(await page.locator("#answer").inputValue(),"Recover this second answer after sudden browser exit");
  assert.equal(store.revision,1,"offline work must not appear as server saved");

  offline=false;
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await page.waitForFunction(()=>document.querySelector("#save-status").textContent.includes("Saved to the workspace"));
  assert.equal(store.answers["2"],"Recover this second answer after sudden browser exit");
  assert.equal(store.revision,2);
  await page.locator("#next").click();
  await page.getByText("What usually causes delays or repeated checking?").waitFor();

  // A second tab starts with revision 2 and makes its own offline edit.
  // Its older local state must not overwrite a concurrent server revision 3.
  // Force only the competing tab offline to remove browser tab-focus timing
  // as a source of nondeterminism; the original tab remains online.
  const competing=await newPage();
  assert.equal(await competing.locator("#recovery").isVisible(),false,
    "a previously synced closed tab must not create a false conflict");
  const denyCompeting=async route=>route.fulfill({status:503,
    contentType:"application/json",body:JSON.stringify({error:"Synthetic offline tab"})});
  await competing.route("**/api/discovery",denyCompeting);
  await competing.locator("#answer").fill("Stale conflicting version from tab B");
  await competing.waitForFunction(()=>document.querySelector("#save-status").textContent.includes("Protected on this device"));
  await page.locator("#answer").fill("Authoritative version written by tab A");
  await page.locator("#save").click();
  await page.waitForFunction(()=>document.querySelector("#save-status").textContent.includes("Saved to the workspace"));
  assert.equal(store.revision,3);
  await competing.unroute("**/api/discovery",denyCompeting);
  await competing.locator("#save").click();
  await competing.locator("#recovery").waitFor({state:"visible"});
  assert.equal(store.answers["3"],"Authoritative version written by tab A",
    "an unsynced second tab never silently overwrites accepted work");
  assert.ok(versionConflictCount>=1,"stale tab must receive a revision conflict");
  await competing.locator("#keep-server").click();
  // Recovery writes the replacement device backup asynchronously. Wait for
  // the displayed, server-confirmed answer rather than reading immediately
  // after the click, which races IndexedDB completion in Chromium.
  await competing.waitForFunction(()=>
    document.querySelector("#answer").value==="Authoritative version written by tab A");
  await competing.locator("#recovery").waitFor({state:"hidden"});

  // Offline screenshot and audio recording must persist locally before upload.
  await competing.locator("#next").click();
  await competing.getByText("Where do you keep documents and evidence that work was done?").waitFor();
  offline=true;
  const image=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9c93QAAAAASUVORK5CYII=","base64");
  await competing.locator("#attachment").setInputFiles({name:"offline.png",mimeType:"image/png",buffer:image});
  await competing.locator("#files li").filter({hasText:"offline.png"}).waitFor();
  await competing.locator("#record").click();
  await competing.getByText("■ Stop recording").waitFor();
  await competing.locator("#record").click();
  await competing.locator("#files li").filter({hasText:"Voice note Q4.webm"}).waitFor();
  await competing.close();
  offline=false;
  page=await newPage();
  await page.waitForFunction(()=>document.querySelectorAll("#files li").length>=2,{timeout:30000});
  await page.waitForFunction(()=>document.querySelectorAll("#files li small").length>=2 &&
    [...document.querySelectorAll("#files li small")].every(n=>n.textContent.includes("Saved to the workspace")),{timeout:30000});
  assert.equal(store.files.filter(f=>f.state==="ready").length,2,"interrupted media must auto-resume and reach server");

  // A confirmed submission remains readable and never loses any answers.
  await page.locator("#answer").fill("Documents are linked to the Sheet");
  await page.locator("#next").click();
  await page.getByText("How do you update the lawyer and clients on progress?").waitFor();
  await page.locator("#answer").fill("Client updates require firm authorization");
  await page.locator("#next").click();
  await page.locator("#complete").waitFor({state:"visible"});
  assert.equal(store.submitted,true);
  assert.equal(store.answers["5"],"Client updates require firm authorization");
  await page.reload();
  await page.locator("#complete").waitFor({state:"visible"});
  assert.equal(store.files.filter(f=>f.state==="ready").length,2);
  assert.ok(serverSaveCount>=5);
  assert.deepEqual(errors,[]);
  console.log("PASS "+engine+" durable-draft browser: encrypted close/reopen, offline, conflict, media recovery, submit");
}finally{
  await context.close();
  await browser.close();
}
