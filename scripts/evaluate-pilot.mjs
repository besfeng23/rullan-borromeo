// Local aggregate metrics only. No free text, names, timestamps or matter IDs.
const allMethods = ["existing", "alternative", "calibugan"];
const reviewCounts = [
  "correctionMinutes",
  "propositionsChecked",
  "unsupportedPropositions",
  "assigneeConfirmed",
  "ownerConfirmed",
];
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
    (data.version === 1 || data.version === 2) &&
      Array.isArray(data.scenarios) &&
      data.scenarios.length > 0 &&
      data.scenarios.length <= 10000,
  );
  const extended = data.version === 2;
  // A missing comparison is different from a failed attempt. Omit the
  // alternative from the entire v2 file only if unavailable to the firm.
  const methods =
    extended && !Object.hasOwn(data.returnUse ?? {}, "alternative")
      ? ["existing", "calibugan"]
      : allMethods;
  const buyerFacts = ["agreementSigned", "activated", "paymentCollected"];
  exact(data.buyer, [
    "monthlyPriceCentavos",
    "response",
    ...(extended ? buyerFacts : []),
  ]);
  if (extended)
    for (const key of buyerFacts)
      check(data.buyer[key] === null || typeof data.buyer[key] === "boolean");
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
    exact(scenario, [
      "sequence",
      "affected",
      "unaffected",
      ...(extended ? ["actionsRequired"] : []),
      ...methods,
    ]);
    if (extended) count(scenario.actionsRequired);
    count(scenario.sequence, 10000);
    check(scenario.sequence > 0 && !seen.has(scenario.sequence));
    seen.add(scenario.sequence);
    count(scenario.affected);
    count(scenario.unaffected);
    for (const method of methods) {
      const row = scenario[method];
      exact(
        row,
        extended ? [...keys, ...reviewCounts, "assessment", "coached"] : keys,
      );
      if (extended) {
        for (const key of reviewCounts) count(row[key]);
        check(
          ["reviewed", "abstained", "failed"].includes(row.assessment) &&
            typeof row.coached === "boolean" &&
            row.correctionMinutes <= row.effortMinutes &&
            row.unsupportedPropositions <= row.propositionsChecked &&
            row.assigneeConfirmed <= scenario.actionsRequired &&
            row.ownerConfirmed <= row.assigneeConfirmed,
        );
      }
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
  const required = extended ? sum(all, "actionsRequired") : null;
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
    if (extended) {
      const propositionsChecked = sum(rows, "propositionsChecked");
      const unsupportedPropositions = sum(rows, "unsupportedPropositions");
      const ownerConfirmed = sum(rows, "ownerConfirmed");
      results[method].review = {
        totalEffortMinutes: sum(rows, "effortMinutes"),
        correctionMinutes: sum(rows, "correctionMinutes"),
        propositionsChecked,
        unsupportedPropositions,
        unsupportedRate: rate(unsupportedPropositions, propositionsChecked),
        abstained: rows.filter((r) => r.assessment === "abstained").length,
        failed: rows.filter((r) => r.assessment === "failed").length,
        coached: rows.filter((r) => r.coached).length,
        actionsRequired: required,
        assigneeConfirmed: sum(rows, "assigneeConfirmed"),
        ownerConfirmed,
        outstanding: required - ownerConfirmed,
        followThroughRate: rate(ownerConfirmed, required),
        independentlyCompleted: rows.filter(
          (r, i) =>
            !r.coached &&
            r.completed &&
            r.ownerConfirmed === all[i].actionsRequired,
        ).length,
      };
    }
  }
  const pairedDifferences = (scenarios) =>
    Object.fromEntries(
      methods
        .filter((m) => m !== "calibugan")
        .map((baseline) => [
          baseline,
          Object.fromEntries(
            [
              "elapsedMinutes",
              "effortMinutes",
              "unbillableMinutes",
              "corrections",
              ...(extended ? ["correctionMinutes"] : []),
            ].map((key) => [
              key,
              median(scenarios.map((s) => s.calibugan[key] - s[baseline][key])),
            ]),
          ),
        ]),
    );
  const independent = extended
    ? matched.filter((s) =>
        methods.every(
          (m) => !s[m].coached && s[m].ownerConfirmed === s.actionsRequired,
        ),
      )
    : [];
  return {
    version: data.version,
    ...(extended ? { comparisonMethods: methods } : {}),
    currency: "PHP",
    scenarios: all.length,
    completedByAll: matched.length,
    excludedFromTimeComparison: all.length - matched.length,
    affected,
    unaffected,
    results,
    medianCalibuganMinusBaseline: pairedDifferences(matched),
    ...(extended
      ? {
          independentFollowThrough: {
            completedByAll: independent.length,
            medianCalibuganMinusBaseline: pairedDifferences(independent),
          },
        }
      : {}),
    buyer: {
      monthlyPriceCentavos: data.buyer.monthlyPriceCentavos,
      response: data.buyer.response,
      ...(extended
        ? Object.fromEntries(buyerFacts.map((k) => [k, data.buyer[k]]))
        : {}),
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
