import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
const root = resolve("dist"),
  mime = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".wasm": "application/wasm",
    ".data": "application/octet-stream",
    ".woff2": "font/woff2",
    ".txt": "text/plain;charset=utf-8",
  };
createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
    // This loopback-only server intentionally has no Google OAuth credentials.
    // Mirror the disabled production read response, never proxy real account data.
    if (pathname === "/api/google-workspace" && req.method === "GET" &&
        ["overview", "status", "ledger"].includes(new URL(req.url, "http://localhost").searchParams.get("op"))) {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store, private", "X-Content-Type-Options": "nosniff" });
      res.end(JSON.stringify({ state: "not_configured" }));
      return;
    }
    const path = resolve(
      root,
      "." + (pathname === "/" ? "/index.html" : ["/product", "/product/"].includes(pathname) ? "/product.html" : ["/inventory", "/inventory/"].includes(pathname) ? "/inventory.html" : pathname),
    );
    if (!path.startsWith(root + sep)) throw Error("Invalid path");
    const body = await readFile(path);
    res.writeHead(200, {
      "Content-Type": mime[extname(path)] || "application/octet-stream",
      "X-Robots-Tag": "noindex, nofollow, noarchive",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}).listen(4173, "127.0.0.1", () =>
  console.log("Private local demonstration: http://127.0.0.1:4173"),
);
