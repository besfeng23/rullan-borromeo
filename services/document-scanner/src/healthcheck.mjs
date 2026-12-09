try {
  const port = process.env.SCANNER_HEALTH_PORT ?? "8787";
  if (!/^\d+$/.test(port)) process.exit(1);
  const response = await fetch(`http://127.0.0.1:${port}/readyz`, {
    signal: AbortSignal.timeout(3000), redirect: "error",
  });
  process.exitCode = response.ok ? 0 : 1;
} catch { process.exitCode = 1; }
