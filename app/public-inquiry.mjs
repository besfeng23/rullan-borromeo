import { createHmac, timingSafeEqual, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { Problem, requireThat, value, email, uuid, providerJson } from "./common.mjs";

export const inquiryCategories = ["Family", "Property", "Estate", "Business", "Civil matter", "Criminal matter", "Other"];
const tag = (key, purpose, text) => createHmac("sha256", key).update(purpose + "\0" + text).digest("hex");
const safeText = (input, max, min = 1) => {
  const result = value(input, max, min);
  requireThat(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(result), 400, "Remove unsupported characters from the form.");
  return result;
};
export function normalizeInquiry(body) {
  requireThat(body && typeof body === "object" && !Array.isArray(body), 400, "Check the consultation form.");
  requireThat(body.consent === true, 400, "Confirm that counsel may review your request and contact you.");
  requireThat(!body.website, 400, "The request could not be accepted. Please reload the form.");
  requireThat(inquiryCategories.includes(body.category), 400, "Choose a matter category.");
  const phone = safeText(body.phone || "", 40, 0);
  requireThat(!phone || /^[+\d\s().-]{6,40}$/.test(phone), 400, "Enter a valid contact number or leave it blank.");
  return {name:safeText(body.name,120),email:email(body.email),phone,category:body.category,
    parties:safeText(body.parties || "",350,0),summary:safeText(body.summary,600,10),consent:true};
}
export function inquiryNetwork(req) {
  // Vercel overwrites this header at its edge. Never accept an IP from the JSON body.
  // https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for
  const ip = String(req.headers["x-vercel-forwarded-for"] || req.headers["x-forwarded-for"] || "").trim();
  requireThat(isIP(ip) !== 0, 503, "The consultation service is temporarily unavailable.");
  return ip;
}
export function createPublicInquiry(cfg, dependencies) {
  return inquiryService(cfg, "calibugan", dependencies);
}

export function createRullanBorromeoInquiry(cfg, dependencies) {
  return inquiryService(cfg, "rullan_borromeo", dependencies);
}

function inquiryService(cfg, practice, {provider = providerJson, now = () => Date.now()} = {}) {
  requireThat(typeof cfg.inquiryKey === "string" && /^[A-Za-z0-9_-]{43}$/.test(cfg.inquiryKey),503,"The consultation service is temporarily unavailable.");
  // Preserve legacy challenges and retries while isolating signatures for the new practice.
  const signingKey = practice === "calibugan" ? cfg.inquiryKey : tag(cfg.inquiryKey, "practice", practice);
  const networkHash = ip => tag(signingKey, "network", ip);
  async function rpc(name,args) {
    const response = await provider(cfg.authUrl + "/rest/v1/rpc/" + practice + "_public_inquiry_" + name, {
      method:"POST",headers:{apikey:cfg.authKey,"Content-Type":"application/json"},
      body:JSON.stringify({server_key:cfg.inquiryKey,...args}),
    });
    if (!response.ok) {
      if(response.data?.code === "PIR01") throw new Problem(429,"Too many requests have been received. Please try again later.");
      if(response.data?.code === "23505") throw new Problem(409,"This request reference already contains a different submission. Start a new request.");
      throw new Problem(503,"Your request could not be confirmed. Retry this same form before starting another request.");
    }
    return response.data;
  }
  return {
    async prepare(ip) {
      requireThat(await rpc("ready",{}) === true,503,"The consultation service is temporarily unavailable.");
      const issued = now(), nonce = randomBytes(16).toString("hex"), data = issued + "." + nonce;
      return {state:"ready",challenge:data + "." + tag(signingKey,"form",data + "." + networkHash(ip))};
    },
    async submit(body,ip) {
      const payload=normalizeInquiry(body),requestId=uuid(body.requestId);
      requireThat(typeof body.challenge === "string" && body.challenge.length < 160,400,"Reload the form before sending your request.");
      const [issued,nonce,signature,...extra]=body.challenge.split(".");
      const age=now()-Number(issued),data=issued+"."+nonce;
      requireThat(!extra.length && /^\d{13}$/.test(issued||"") && /^[a-f0-9]{32}$/.test(nonce||"") && /^[a-f0-9]{64}$/.test(signature||"") && age>=2000 && age<=3600000,400,"Please reload the form and take a moment to check your request.");
      const expected=tag(signingKey,"form",data+"."+networkHash(ip));
      requireThat(timingSafeEqual(Buffer.from(signature,"hex"),Buffer.from(expected,"hex")),400,"Reload the form before sending your request.");
      const result=await rpc("submit",{request_id:requestId,payload,network_hash:networkHash(ip),contact_hash:tag(signingKey,"contact",payload.email)});
      requireThat(result?.received === true && /^QI-[A-F0-9]{12}$/.test(result.reference||""),503,"Your request could not be confirmed. Retry this same form before starting another request.");
      return {received:true,reference:result.reference};
    },
  };
}
