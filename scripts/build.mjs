// Builds ESM (dist/esm, also the CLI) and CommonJS (dist/cjs) so the client works from
// `import` and from `require` (e.g. Playwright suites compiled to CommonJS).
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";

const tsc = (args) => execFileSync("pnpm", ["exec", "tsc", ...args], { stdio: "inherit" });

rmSync("dist", { recursive: true, force: true });

tsc(["-p", "tsconfig.json"]);
tsc(["-p", "tsconfig.cjs.json"]);

mkdirSync("dist/cjs", { recursive: true });
writeFileSync("dist/cjs/package.json", JSON.stringify({ type: "commonjs" }) + "\n");
chmodSync("dist/esm/cli.js", 0o755);
