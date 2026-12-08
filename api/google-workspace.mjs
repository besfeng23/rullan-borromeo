import { googleWorkspaceRequest } from "../app/google-workspace.mjs";
export default function handler(req, res) {
  return googleWorkspaceRequest(req, res).catch(() => {
    if (res.headersSent) return res.end();
    res.statusCode = 503;
    res.setHeader("Cache-Control", "no-store, private");
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ state: "unavailable" }));
  });
}
