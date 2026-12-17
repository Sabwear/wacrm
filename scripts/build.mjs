import { execSync } from "node:child_process";

const inWorkersBuilds = Boolean(process.env.WORKERS_CI);
const insideOpenNext =
  process.env.NEXT_PRIVATE_STANDALONE === "true" ||
  process.env.__OPENNEXT_BUILDING === "1";

if (!insideOpenNext) {
  execSync("node scripts/bundle-migrations.mjs", {
    stdio: "inherit",
    env: process.env,
  });
}

if (inWorkersBuilds && !insideOpenNext) {
  execSync("npx opennextjs-cloudflare build", {
    stdio: "inherit",
    env: { ...process.env, __OPENNEXT_BUILDING: "1" },
  });
} else {
  execSync("npx next build", {
    stdio: "inherit",
    env: process.env,
  });
}
