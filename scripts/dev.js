import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
let api;
let frontend;
let shuttingDown = false;

function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  process.exitCode = code;
  for (const child of [frontend, api]) {
    if (child && child.exitCode === null && !child.killed) child.kill();
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => shutdown());
}

async function waitForApi() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (api.exitCode !== null) throw new Error("The API process exited during startup.");
    try {
      const response = await fetch("http://127.0.0.1:3001/api/health", { signal: AbortSignal.timeout(1000) });
      if (response.ok) return;
    } catch {
      await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
    }
  }
  throw new Error("The API did not become healthy within 30 seconds.");
}

async function apiIsHealthy() {
  try {
    const response = await fetch("http://127.0.0.1:3001/api/health", { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}

try {
  if (!(await apiIsHealthy())) {
    api = spawn(process.execPath, [resolve(root, "server.js")], {
      cwd: root,
      env: process.env,
      stdio: "inherit",
    });
    api.on("error", (error) => {
      console.error("Could not start the Converse API server:", error.message);
      shutdown(1);
    });
    api.on("exit", (code) => {
      if (!shuttingDown) {
        console.error(`The Converse API server stopped${code === null ? "" : ` with code ${code}`}.`);
        shutdown(code || 1);
      }
    });
    await waitForApi();
  }
} catch (error) {
  console.error(`${error.message} Check the API startup output above.`);
  shutdown(1);
}

if (!shuttingDown) {
  frontend = spawn(process.execPath, [
    resolve(root, "node_modules/vite/bin/vite.js"),
    "--host",
    "127.0.0.1",
    ...process.argv.slice(2),
  ], {
    cwd: root,
    env: process.env,
    stdio: "inherit",
  });
  frontend.on("error", (error) => {
    console.error("Could not start the Converse web app:", error.message);
    shutdown(1);
  });
  frontend.on("exit", (code) => {
    if (!shuttingDown) shutdown(code || 0);
  });
}
