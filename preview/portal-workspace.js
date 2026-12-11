const connect = "/api/google-workspace?op=connect&amp;surface=portal";
const link = label => '<a class="office-link" href="' + connect + '">' + label + "</a>";
const button = (id, label) => '<button type="button" class="secondary" data-google="' + id + '">' + label + "</button>";

export function portalConnection(state, failed = false) {
  const states = {
    loading: ["Checking the Google connection…", ""],
    connected: ["Your office Google account is connected.", button("disconnect", "Disconnect Google")],
    signed_out: ["Sign in with an approved office Google account.", link("Connect Google Workspace")],
    session_expired: ["Your Google connection expired.", link("Reconnect Google Workspace")],
    not_configured: ["Google sign-in is currently unavailable for this firm.", ""],
    unavailable: ["Google connection status could not be checked.", button("retry", "Try again")],
  };
  const [message, action] = states[state] || states.unavailable;
  return '<h2>Google Workspace connection</h2><p role="status">' + message +
    (failed ? " The last sign-in was not completed." : "") + '</p>' + action;
}

export async function loadPortalConnection(panel) {
  if (!panel) return;
  const failed = new URLSearchParams(location.search).get("google") === "not-connected";
  const render = state => { if (panel.isConnected) panel.innerHTML = portalConnection(state, failed); };
  try {
    const response = await fetch("/api/google-workspace?op=status", {cache: "no-store", credentials: "same-origin"});
    if (!response.ok) throw Error("Status unavailable");
    const { state, expiresAt } = await response.json();
    if (!panel.isConnected) return;
    const duration = Number(expiresAt) * 1000 - Date.now();
    if (state === "connected" && Number.isFinite(duration)) {
      if (duration <= 0) { render("session_expired"); return; }
      setTimeout(() => render("session_expired"), Math.min(duration, 3000000));
    }
    render(state);
  } catch { render("unavailable"); }
  panel.onclick = async event => {
    const action = event.target.closest("button")?.dataset.google;
    if (action === "retry") return loadPortalConnection(panel);
    if (action !== "disconnect") return;
    try {
      const response = await fetch("/api/google-workspace?op=disconnect", {method:"POST", credentials:"same-origin"});
      if (!response.ok) throw Error("Disconnect failed");
      // A replacement node also invalidates the old session expiry timer.
      const fresh = panel.cloneNode(false);
      panel.replaceWith(fresh);
      await loadPortalConnection(fresh);
    } catch { render("unavailable"); }
  };
}
