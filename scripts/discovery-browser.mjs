// Browser contract checks use synthetic API responses and dummy attachments.
// They do not prove live Supabase or microphone device permissions.
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {chromium,webkit} from "playwright";
const engine=process.env.CALIBUGAN_QA_BROWSER||"chromium";
assert.ok(["chromium","webkit"].includes(engine));
const origin=new URL(process.env.CALIBUGAN_QA_ORIGIN||"http://127.0.0.1:4173").origin;
const browser=await({chromium,webkit}[engine]).launch({headless:true,...(engine==="chromium"&&process.env.CALIBUGAN_CHROMIUM?{executablePath:process.env.CALIBUGAN_CHROMIUM}:{})});
const output=process.env.CALIBUGAN_QA_OUTPUT||"screenshots";
await mkdir(output,{recursive:true});
const receipt=[],errors=[],token="A".repeat(43);
try{
 for(const [width,height]of[[320,740],[390,844],[1440,1000]]){
  let store={name:"",answers:{},files:[],submitted:false,revision:0},calls=[];
  const context=await browser.newContext({viewport:{width,height},acceptDownloads:false});
  const page=await context.newPage();
  page.on("pageerror",e=>errors.push(e.message));
  // Synthetic browser recorder verifies the voice-note capture->upload path.
  // This is not a physical microphone or mobile OS permission test.
  await page.addInitScript(()=>{
    const sample=new Uint8Array([0x1a,0x45,0xdf,0xa3,0x9f,0x42,0x86,0x81,0x01]);
    Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{
      getUserMedia:async()=>({getTracks:()=>[{stop(){}}]})
    }});
    class FakeRecorder{
      static isTypeSupported(type){return type.startsWith("audio/webm");}
      constructor(){this.state="inactive";this.mimeType="audio/webm";}
      start(){this.state="recording";}
      stop(){this.state="inactive";this.ondataavailable?.({data:new Blob([sample],{type:"audio/webm"})});this.onstop?.();}
    }
    Object.defineProperty(window,"MediaRecorder",{configurable:true,value:FakeRecorder});
  });
  await page.route("**/api/discovery",async route=>{
    const request=route.request(),body=request.postDataJSON();
    calls.push({op:body.op,token:body.token});
    assert.equal(body.token,token);
    let result={};
    if(body.op==="open")result={...store};
    else if(body.op==="save"||body.op==="submit"){
      if(body.payload.expectedRevision!==store.revision){
        if(body.op==="save"&&body.payload.name===store.name&&JSON.stringify(body.payload.answers)===JSON.stringify(store.answers)){
          result={saved:true,submitted:false,revision:store.revision};
        }else return route.fulfill({status:409,contentType:"application/json",
          body:JSON.stringify({error:"Another saved version exists."})});
      }else{
        if(body.payload.name!==store.name||JSON.stringify(body.payload.answers)!==JSON.stringify(store.answers)){
          store.revision++;
          store.name=body.payload.name;store.answers=body.payload.answers;
        }
        if(body.op==="submit")store.submitted=true;
        result={saved:true,submitted:store.submitted,revision:store.revision};
      }
    }
    else if(body.op==="file.begin"){store.files.push({...body.payload,state:"uploading"});result={id:body.payload.id,state:"uploading"};}
    else if(body.op==="file.part")result={received:true,index:body.payload.index};
    else if(body.op==="file.complete"){const f=store.files.find(f=>f.id===body.payload.id);f.state="ready";result={complete:true};}
    else if(body.op==="file.remove"){store.files=store.files.filter(f=>f.id!==body.payload.id);result={removed:true};}
    await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify({result})});
  });
  page.on("dialog",async d=>d.accept());
  await page.goto(origin+"/discovery.html#"+token);
  await page.locator("#form").waitFor({state:"visible"});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,"no horizontal overflow");
  assert.equal(await page.locator("#question-title").textContent(),"How do you track work in your current Google Sheet?");
  await page.screenshot({path:output+"/discovery-"+engine+"-"+width+".png",fullPage:true});
  await page.locator("#answer").fill("Synthetic spreadsheet task example");
  await page.locator("#respondent").fill("Synthetic MJ");
  await page.locator("#next").click();
  await page.getByText("Which three government transactions do you handle most often?").waitFor();
  assert.equal(store.answers["1"],"Synthetic spreadsheet task example");
  const img=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9c93QAAAAASUVORK5CYII=","base64");
  await page.locator("#attachment").setInputFiles({name:"synthetic-screenshot.png",mimeType:"image/png",buffer:img});
  await page.waitForFunction(()=>[...document.querySelectorAll("#files li")].some(li=>
    li.textContent.includes("synthetic-screenshot.png")&&li.textContent.includes("Saved to the workspace")));
  assert.ok(calls.some(c=>c.op==="file.begin"));assert.ok(calls.some(c=>c.op==="file.part"));
  await page.locator("#record").click();
  await page.getByText("■ Stop recording").waitFor();
  await page.locator("#record").click();
  // Wait for the saved attachment list, not the earlier upload progress message.
  await page.waitForFunction(()=>[...document.querySelectorAll("#files li")].some(li=>
    li.textContent.includes("Voice note Q2.webm")&&li.textContent.includes("Saved to the workspace")));
  assert.ok(store.files.some(f=>f.mime==="audio/webm"&&f.state==="ready"),"voice note uploaded after recorded stop");
  await page.reload();
  await page.locator("#form").waitFor({state:"visible"});
  assert.equal(store.name,"Synthetic MJ");
  assert.ok(store.files[0]?.state==="ready");
  assert.equal(await page.locator("#question-title").textContent(),"What usually causes delays or repeated checking?","reopens on first unanswered question");
  for(let i=2;i<=4;i++){
    await page.locator("#answer").fill("Synthetic answer "+(i+1));
    await page.locator("#next").click();
  }
  await page.locator("#complete").waitFor({state:"visible"});
  assert.equal(store.submitted,true);
  await page.reload();await page.locator("#complete").waitFor({state:"visible"});
  assert.equal(await page.locator("#form").isVisible(),false);
  receipt.push({width,height,checks:["responsive","draft persistence","file upload","resume","submission lock"],calls:calls.length});
  await context.close();
 }
 assert.deepEqual(errors,[]);
 console.log("Paralegal discovery form: "+receipt.length+" "+engine+" viewports passed, synthetic API.");
 await writeFile(output+"/discovery-"+engine+"-acceptance.json",JSON.stringify({engine,receipt,errors,proof:"Synthetic intercepted API only; not live persistence or microphone hardware verification."},null,2));
}finally{await browser.close();}
