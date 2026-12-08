// The public homepage never starts the browser database. Legacy hosted hashes
// go to the authenticated, server-backed office or client portal.
const local=["localhost","127.0.0.1","[::1]"].includes(location.hostname);
const reference=local||new URLSearchParams(location.search).get("workspace")==="reference";
if(reference){
  document.documentElement.dataset.reference="true";
  import("/app.js?v=practice-17").catch(()=>{const p=document.getElementById("startup-initial");if(p)p.textContent="Unable to initialize the reference workspace.";});
}else{
  const routes={today:"office",office:"office",matters:"matters",matter:"matters",docket:"docket",calendar:"docket",tasks:"docket",intake:"intake",clients:"intake",documents:"documents",notes:"documents",releases:"manage",billing:"billing",workspace:"workspace",research:"office",settings:"office",client:"client",manage:"manage"};
  function route(){const h=location.hash.slice(1).split("/")[0];if(Object.prototype.hasOwnProperty.call(routes,h))location.replace("/portal.html#"+routes[h]);}
  route();window.addEventListener("hashchange",route);
}
