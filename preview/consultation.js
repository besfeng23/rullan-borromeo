const form=document.getElementById("consultation-form"),button=document.getElementById("submit-request"),status=document.getElementById("form-status"),retry=document.getElementById("retry-form");
let challenge="",requestId=crypto.randomUUID(),busy=false,submitted=null;
const lockFields=locked=>form.querySelectorAll("input,select,textarea").forEach(field=>{field.disabled=locked;});
const announce=(message,error=false)=>{status.textContent=message;status.dataset.error=String(error);status.classList.toggle("error",!!(error&&message));if(error&&message){status.setAttribute("role","alert");status.setAttribute("aria-live","assertive");}else{status.setAttribute("role","status");status.setAttribute("aria-live","polite");}};
async function call(body){
  const response=await fetch("/api/public-inquiry",{method:body?"POST":"GET",credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer",headers:body?{"Content-Type":"application/json"}:{},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok){const error=new Error(result.error||"Your request could not be confirmed. Retry this form before starting another request.");error.status=response.status;throw error;}
  return result;
}
async function prepare(){
  if(busy)return;busy=true;button.disabled=true;retry.hidden=true;announce("Opening the request form…");
  try{const result=await call();if(result.state!=="ready"||typeof result.challenge!=="string")throw Error("The consultation service is temporarily unavailable.");challenge=result.challenge;announce("");button.disabled=false;}
  catch{announce("Consultation requests are temporarily unavailable. Please try reloading the form in a moment.",true);retry.hidden=false;}
  finally{busy=false;}
}
retry.addEventListener("click",prepare);
form.addEventListener("submit",async event=>{
  event.preventDefault();if(busy||!challenge||(!submitted&&!form.reportValidity()))return;
  busy=true;button.disabled=true;retry.hidden=true;announce("Sending your request…");
  if(!submitted)submitted={...Object.fromEntries(new FormData(form)),consent:form.elements.consent.checked};
  // Uncertain retries keep both the original reference and exact submitted fields.
  const data=submitted;lockFields(true);
  try{
    const result=await call({...data,requestId,challenge});
    if(result.received!==true||!/^QI-[A-F0-9]{12}$/.test(result.reference||""))throw Error("Your request could not be confirmed. Retry this form before starting another request.");
    form.reset();challenge="";submitted=null;
    document.getElementById("receipt-reference").textContent=result.reference;
    document.getElementById("form-area").hidden=true;const confirmation=document.getElementById("confirmation");confirmation.hidden=false;confirmation.focus({preventScroll:true});confirmation.scrollIntoView({behavior:"auto",block:"start"});
  }catch(error){announce(error.name==="TimeoutError"||error.name==="TypeError"?"Your request could not be confirmed. Retry this same form before starting another request.":error.message,true);if([400,429].includes(error.status)){submitted=null;lockFields(false);if(error.status===400)retry.hidden=false;}else{button.textContent="Retry the same request";}}
  finally{busy=false;if(challenge)button.disabled=false;}
});
// No personal input, challenge, or receipt is written to browser storage or analytics.
prepare();
