import { spawn } from "node:child_process";
import { resolve, delimiter } from "node:path";
import { existsSync } from "node:fs";
const root = resolve(import.meta.dirname, "..");
const env = { ...process.env };
if (existsSync(resolve(root, ".toolchain/cargo/bin/cargo"))) {
  env.CARGO_HOME = resolve(root, ".toolchain/cargo");
  env.RUSTUP_HOME = resolve(root, ".toolchain/rustup");
  env.PATH = `${resolve(root, ".toolchain/cargo/bin")}${delimiter}${env.PATH}`;
}
const p = spawn(
  resolve(root, "node_modules/.bin/tauri"),
  process.argv.slice(2),
  { cwd: root, env, stdio: "inherit" },
);
p.on("exit", (code) => process.exit(code ?? 1));
