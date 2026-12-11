import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
const html=await readFile(new URL("../preview/inventory.html",import.meta.url),"utf8");
const config=JSON.parse(await readFile(new URL("../vercel.json",import.meta.url),"utf8"));
test("inventory is an isolated static, non-indexed capability overview",()=>{
  assert.match(html,/noindex,nofollow,noarchive/);
  assert.doesNotMatch(html,/<script\b|<form\b|<iframe\b|\/api\/|googletagmanager|supabase\.co/i);
  assert.match(html,/Available now/);
  assert.match(html,/Built, awaiting release/);
  assert.match(html,/Next to complete/);
  assert.match(html,/Illustration only/);
  assert.match(html,/Do not promise yet/);
  for(const id of ["available","connect","developed","next","marketing"]) assert.match(html,new RegExp('id="'+id+'"'));
  for(const source of ["/inventory","/inventory/","/inventory.html"]){
    if(source!=="/inventory.html")assert.ok(config.rewrites.some(x=>x.source===source&&x.destination==="/inventory.html"));
    const csp=config.headers.find(x=>x.source===source)?.headers.find(x=>x.key==="Content-Security-Policy")?.value;
    assert.match(csp,/script-src 'none'/);
    assert.match(csp,/connect-src 'none'/);
  }
});

test("inventory describes the system without treating the lawyer's surname as a software brand",()=>{
  assert.match(html, /<title>What we have built — Legal Practice Platform<\/title>/);
  assert.doesNotMatch(html.replace("https://calibugan.vercel.app/inventory",""), /calibugan/i);
});
