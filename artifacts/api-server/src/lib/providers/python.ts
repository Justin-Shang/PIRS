/**
 * Shared helper: run a Python script from the venv and parse stdout as JSON.
 * The venv is created at /home/runner/.pirs-venv by the setup script.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../logger.js";

const VENV_PYTHON = "/home/runner/.pirs-venv/bin/python3";
// esbuild bundles everything into dist/index.mjs, so import.meta.url resolves to
// dist/index.mjs (not dist/lib/providers/python.mjs). One level up from dist/ is
// the artifact root; then src/python holds the scripts.
const SCRIPTS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "python");

export async function runPythonScript(scriptName: string, args: string[], timeoutMs = 30000): Promise<Record<string, unknown>> {
  const scriptPath = path.join(SCRIPTS_DIR, scriptName);

  return new Promise((resolve, reject) => {
    const child = spawn(VENV_PYTHON, [scriptPath, ...args], {
      timeout: timeoutMs,
      env: { ...process.env, PYTHONUNBUFFERED: "1" },
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });

    child.on("close", (code) => {
      if (stderr) logger.debug({ scriptName, stderr: stderr.slice(0, 500) }, "Python stderr");
      if (code !== 0) {
        reject(new Error(`Python script ${scriptName} exited with code ${code}: ${stderr.slice(0, 200)}`));
        return;
      }
      try {
        // Some Python libraries (e.g. baostock) print non-JSON lines to stdout
        // before the actual JSON result (e.g. "login success!").
        // Find the last line that looks like a JSON object or array.
        const lines = stdout.trim().split("\n");
        const jsonLine = [...lines].reverse().find(l => {
          const t = l.trim();
          return (t.startsWith("{") && t.endsWith("}")) ||
                 (t.startsWith("[") && t.endsWith("]"));
        });
        if (!jsonLine) throw new Error("No JSON line found in output");
        resolve(JSON.parse(jsonLine));
      } catch {
        reject(new Error(`Failed to parse Python output: ${stdout.slice(0, 300)}`));
      }
    });

    child.on("error", reject);
  });
}
