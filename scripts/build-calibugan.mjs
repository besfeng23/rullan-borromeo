import { mkdir, copyFile } from "node:fs/promises";
import { buildDemo } from "./build-demo.mjs";
await mkdir("dist/assets", {recursive:true});
await buildDemo();
for (const file of ["index.html","style.css","app.js","heritage.css","heritage.webp"]) await copyFile("preview/"+file,"dist/"+file);
await copyFile("web/demo-transport.js","dist/assets/demo-transport.js");
await mkdir("dist/fonts",{recursive:true});
for(const file of ["instrumentsans.woff2","instrumentserif.woff2","instrumentsans-license.txt","instrumentserif-license.txt"]) await copyFile("preview/fonts/"+file,"dist/fonts/"+file);
console.log("Calibugan built in dist/.");
