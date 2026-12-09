// Local aggregate metrics only. No free text, names, timestamps or matter IDs.
const methods = ["existing", "alternative", "calibugan"];
const keys = [
  "completed",
  "elapsedMinutes",
  "effortMinutes",
  "unbillableMinutes",
  "corrections",
  "duplicateEntries",
  "duplicateUploads",
  "missed",
  "falseFlags",
  "processingCentavos",
  "supportCentavos",
];
const check = (valid) => {
  if (!valid) throw Error("Invalid anonymous pilot observations.");
};
function exact(object, fields) {
  check(
    object &&
      typeof object === "object" &&
      !Array.isArray(object) &&
      Object.keys(object).length === fields.length &&
      fields.every((k) => Object.hasOwn(object, k)),
  );
}
const count = (n, max = 1000000) =>
  check(Number.isSafeInteger(n) && n >= 0 && n <= max);
const median = (numbers) => {
  if (!numbers.length) return null;
  const sorted = [...numbers].sort((a, b) => a - b);
  return (
    (sorted[Math.floor((sorted.length - 1) / 2)] +
      sorted[Math.floor(sorted.length / 2)]) /
    2
  );
};
const rate = (n, d) => (d ? Math.round((10000 * n) / d) / 10000 : null);
const sum = (rows, key) => rows.reduce((n, row) => n + row[key], 0);

export function evaluatePilot(data) {
  exact(data, ["version", "scenarios", "returnUse", "buyer"]);
  check(
    data.version === 1 &&
      Array.isArray(data.scenarios) &&
      data.scenarios.length > 0 &&
      data.scenarios.length <= 10000,
  );
  exact(data.buyer, ["monthlyPriceCentavos", "response"]);
  check(["yes", "no", "undecided", "not_asked"].includes(data.buyer.response));
  if (data.buyer.response === "not_asked")
    check(data.buyer.monthlyPriceCentavos === null);
  else {
    count(data.buyer.monthlyPriceCentavos, 1e10);
    check(data.buyer.monthlyPriceCentavos > 0);
  }
  exact(data.returnUse, methods);
  for (const method of methods) {
    const use = data.returnUse[method];
    exact(use, [
      "eligibleUsers",
      "returningUsers",
      "independentReturners",
      "repeatSessions",
    ]);
    for (const n of Object.values(use)) count(n);
    check(
      use.eligibleUsers >= use.returningUsers &&
        use.returningUsers >= use.independentReturners &&
        use.repeatSessions >= use.returningUsers &&
        (use.returningUsers !== 0 || use.repeatSessions === 0),
    );
  }
  const seen = new Set();
  for (const scenario of data.scenarios) {
    exact(scenario, ["sequence", "affected", "unaffected", ...methods]);
    count(scenario.sequence, 10000);
    check(scenario.sequence > 0 && !seen.has(scenario.sequence));
    seen.add(scenario.sequence);
    count(scenario.affected);
    count(scenario.unaffected);
    for (const method of methods) {
      const row = scenario[method];
      exact(row, keys);
      check(typeof row.completed === "boolean");
      for (const key of keys.slice(1))
        count(row[key], key.endsWith("Centavos") ? 1e9 : 1e6);
      check(
        row.unbillableMinutes <= row.effortMinutes &&
          row.missed <= scenario.affected &&
          row.falseFlags <= scenario.unaffected,
      );
    }
  }

  const all = data.scenarios;
  const matched = all.filter((s) => methods.every((m) => s[m].completed));
  const affected = sum(all, "affected"),
    unaffected = sum(all, "unaffected");
  const results = {};
  for (const method of methods) {
    const rows = all.map((s) => s[method]),
      complete = rows.filter((x) => x.completed).length;
    const cost = sum(rows, "processingCentavos") + sum(rows, "supportCentavos");
    const missed = sum(rows, "missed"),
      falseFlags = sum(rows, "falseFlags"),
      hits = affected - missed;
    const use = data.returnUse[method];
    results[method] = {
      completed: complete,
      unfinished: rows.length - complete,
      corrections: sum(rows, "corrections"),
      duplicateEntries: sum(rows, "duplicateEntries"),
      duplicateUploads: sum(rows, "duplicateUploads"),
      missed,
      falseFlags,
      recall: rate(hits, affected),
      precision: rate(hits, hits + falseFlags),
      falsePositiveRate: rate(falseFlags, unaffected),
      totalUnbillableMinutes: sum(rows, "unbillableMinutes"),
      processingCentavos: sum(rows, "processingCentavos"),
      supportCentavos: sum(rows, "supportCentavos"),
      totalCentavos: cost,
      centavosPerCompletion: complete ? Math.round(cost / complete) : null,
      repeatSessions: use.repeatSessions,
      eligibleUsers: use.eligibleUsers,
      returningUsers: use.returningUsers,
      independentReturners: use.independentReturners,
      returnRate: rate(use.returningUsers, use.eligibleUsers),
      independentReturnRate: rate(use.independentReturners, use.eligibleUsers),
      matchedMedians: Object.fromEntries(
        [
          "elapsedMinutes",
          "effortMinutes",
          "unbillableMinutes",
          "corrections",
        ].map((key) => [key, median(matched.map((s) => s[method][key]))]),
      ),
    };
  }
  const pairedDifferences = {};
  for (const baseline of ["existing", "alternative"]) {
    pairedDifferences[baseline] = Object.fromEntries(
      [
        "elapsedMinutes",
        "effortMinutes",
        "unbillableMinutes",
        "corrections",
      ].map((key) => [
        key,
        median(matched.map((s) => s.calibugan[key] - s[baseline][key])),
      ]),
    );
  }
  return {
    version: 1,
    currency: "PHP",
    scenarios: all.length,
    completedByAll: matched.length,
    excludedFromTimeComparison: all.length - matched.length,
    affected,
    unaffected,
    results,
    medianCalibuganMinusBaseline: pairedDifferences,
    buyer: {
      monthlyPriceCentavos: data.buyer.monthlyPriceCentavos,
      response: data.buyer.response,
    },
  };
}

if (import.meta.main) {
  try {
    check(process.argv.length === 2 && !process.stdin.isTTY);
    const chunks = [];
    let bytes = 0;
    for await (const chunk of process.stdin) {
      bytes += chunk.length;
      check(bytes <= 16 * 1024 * 1024);
      chunks.push(chunk);
    }
    const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    console.log(JSON.stringify(evaluatePilot(input), null, 2));
  } catch {
    console.error(
      "Provide anonymous, matched JSON on standard input. See docs/PILOT-EVALUATION.md.",
    );
    process.exitCode = 1;
  }
}
