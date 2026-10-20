import { spawn } from "node:child_process";

export function formatCommand(command, args) {
  return [command, ...args].map(quoteForDisplay).join(" ");
}

export function commandExists(command) {
  return new Promise((resolve) => {
    let child;

    try {
      child = spawn(command, ["--version"], { stdio: "ignore" });
    } catch {
      resolve(false);
      return;
    }

    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });
}

export function runCaptured(command, args, options = {}) {
  return new Promise((resolve) => {
    let child;

    try {
      child = spawn(command, args, {
        cwd: options.cwd ?? process.cwd(),
        env: options.env ?? process.env,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      resolve(failedResult(command, args, error));
      return;
    }

    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      resolve(failedResult(command, args, error, stdout, stderr));
    });
    child.once("close", (code) => {
      resolve({ command, args, code, stdout, stderr, error: null });
    });
  });
}

export function runInteractive(command, args, options = {}) {
  return new Promise((resolve) => {
    let child;

    try {
      child = spawn(command, args, {
        cwd: options.cwd ?? process.cwd(),
        env: options.env ?? process.env,
        shell: false,
        stdio: "inherit",
      });
    } catch (error) {
      resolve(failedResult(command, args, error));
      return;
    }

    child.once("error", (error) => {
      resolve(failedResult(command, args, error));
    });
    child.once("close", (code) => {
      resolve({ command, args, code, stdout: "", stderr: "", error: null });
    });
  });
}

function failedResult(command, args, error, stdout = "", stderr = "") {
  return {
    command,
    args,
    code: null,
    stdout,
    stderr,
    error,
  };
}

function quoteForDisplay(argument) {
  const value = String(argument);

  if (/^[A-Za-z0-9_./:@=+-]+$/.test(value)) {
    return value;
  }

  return `'${value.replaceAll("'", "'\\''")}'`;
}
