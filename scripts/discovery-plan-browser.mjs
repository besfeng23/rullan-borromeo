// Synthetic reviewer UI acceptance: no live client/attorney data is used.
// The source-linked plan is a proposal until an MFA-authorized review.
import assert from "node:assert/strict";
import {chromium,webkit} from "playwright";
const engine=process.env.CALIBUGAN_QA_BROWSER||"chromium";
const browser=await ({chromium,webkit}[engine]).launch({headless:true});
const origin=new URL(process.env.CALIBUGAN_QA_ORIGIN||"http://127.0.0.1:4173").origin;
try{
  for(const viewport of [{width:390,height:844},{width:1440,height:900}]){
    const context=await browser.newContext({viewport});
    const page=await context.newPage(),errors=[];
    const respondent="Synthetic paralegal";
    let reviewed=false,originalChanges=0;
    const baseline=[
      "Core problem","Users and buyer","Product definition","MVP scope",
      "Google Workspace integration","Lawyer control and citations",
      "Validation and pilot","Risks and open questions"
    ].map((title,i)=>({section:i+1,title,baseline:"Agreed source-first working plan section."}));
    let evidence=[{
      id:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",inviteId:"dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      section:5,question:1,revision:2,sourceLabel:respondent,
      submittedAt:"2026-12-11T08:00:00Z",status:"awaiting_review",note:"",
      answer:"Our original Google Sheet contains formulas that must remain intact.",
      files:[{id:"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",name:"sheet-sample.png",mime:"image/png"}]
    }];
    const history=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("dialog",d=>d.accept());
    await page.route("**/api/client-portal",async route=>{
      const body=route.request().postDataJSON();let response;
      if(body.op==="state"){
        response={state:"ready",memberships:[{scope:"live",role:"attorney"}]};
      }else if(body.op==="discovery.admin" && body.action==="list"){
        originalChanges++;
        response={result:[{id:"dddddddd-dddd-4ddd-8ddd-dddddddddddd",label:respondent,
          name:respondent,createdAt:"2026-12-11T07:00:00Z",submittedAt:"2026-12-11T08:00:00Z",
          expiresAt:"2027-01-11T07:00:00Z",answers:{"1":evidence[0].answer},files:[]}]};
      }else if(body.op==="discovery.plan" && body.action==="list"){
        response={result:{baseline,evidence,workingPlan:history,
          aiSummaries:[{inviteId:evidence[0].inviteId,sourceRevision:2,processor:"chatgpt",
            processedAt:"2026-12-11T08:01:00Z",
            analysis:{findings:[{section:5,question:1,observation:"AI draft: preserve the existing Sheet.",
              evidence:"Q1, original reported practice",implication:"Inspect the firm's tracker before mapping.",
              uncertainty:"Specific formulas are unverified."}]}}],
          processing:[{inviteId:evidence[0].inviteId,state:"completed",revision:2}]}};
      }else if(body.op==="discovery.plan" && body.action==="review"){
        assert.equal(body.scope,"live");
        assert.equal(body.payload.id,evidence[0].id);
        assert.equal(body.payload.decision,"accepted");
        assert.ok(body.payload.note?.length>=5);
        reviewed=true;evidence[0]={...evidence[0],status:"accepted",note:body.payload.note};
        history.push({id:1,section:5,inviteId:evidence[0].inviteId,question:1,note:body.payload.note});
        response={result:{updated:true,decision:"accepted"}};
      }else throw Error("Unexpected portal call: "+body.op+" "+body.action);
      await route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(response)});
    });
    await page.goto(origin+"/discovery-review.html");
    await page.locator("#review").waitFor({state:"visible"});
    await page.locator("#plan-evidence .plan-record").first().waitFor();
    assert.equal(await page.locator("#plan-evidence .plan-record").count(),8);
    const target=page.locator("#plan-evidence .plan-record").filter({hasText:"Google Workspace integration"});
    await target.locator(".plan-impact > .plan-question").waitFor();
    assert.ok((await target.textContent()).includes("formula"));
    assert.ok((await target.textContent()).includes("CHATGPT ANALYSIS"));
    assert.ok((await target.textContent()).includes("UNVERIFIED"));
    assert.ok((await target.textContent()).includes("Specific formulas are unverified"));
    await target.locator(".plan-review-note").fill("Keep the original sheet and preserve its formulas.");
    await target.getByRole("button",{name:"Accept as evidence"}).click();
    await page.waitForFunction(()=>document.querySelector("#plan-automation-status")?.textContent.includes("1 accepted"));
    assert.equal(reviewed,true);
    assert.ok(originalChanges>=2);
    assert.ok((await target.textContent()).includes("Accepted into working-plan evidence"));
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>window.innerWidth),false);
    assert.deepEqual(errors,[]);
    await context.close();
  }
  console.log("PASS "+engine+" · plan evidence from submission mapped to eight approved sections; attorney accepted source, responsive");
}finally{await browser.close();}
