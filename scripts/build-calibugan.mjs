import { mkdir, copyFile } from "node:fs/promises";
import { buildDemo } from "./build-demo.mjs";
await mkdir("dist/assets", {recursive:true});
await buildDemo();
for (const file of ["index.html","style.css","app.js"]) await copyFile("preview/"+file,"dist/"+file);
await copyFile("web/demo-transport.js","dist/assets/demo-transport.js");
console.log("Private Calibugan concept built in dist/.");
