import { stat } from "node:fs/promises";

const WINDOWS_FOLDER_PICKER_SCRIPT = [
  "Add-Type -AssemblyName System.Windows.Forms",
  "$dialog = New-Object System.Windows.Forms.FolderBrowserDialog",
  "$dialog.Description = 'Select a local folder for Foregit'",
  "if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }",
].join("; ");

export async function chooseDirectory({
  runCaptured,
  platform = process.platform,
  title = "Foregit",
  initialDirectory = process.cwd(),
  statPath = stat,
} = {}) {
  if (typeof runCaptured !== "function") {
    throw new TypeError("chooseDirectory requires runCaptured");
  }

  const startDirectory = await isDirectory(initialDirectory, statPath)
    ? initialDirectory
    : process.cwd();
  for (const candidate of directoryPickerCandidates({ platform, title, initialDirectory: startDirectory })) {
    const result = await runCaptured(candidate.command, candidate.args, candidate.options);
    if (result.error !== null && result.error !== undefined) {
      continue;
    }

    const directory = result.stdout.trim();
    if (result.code === 0) {
      if (directory.length === 0) {
        return { kind: "cancelled" };
      }
      if (await isDirectory(directory, statPath)) {
        return { kind: "selected", directory };
      }
      return { kind: "invalid", directory };
    }

    if (result.code === 1 && directory.length === 0 && result.stderr.trim().length === 0) {
      return { kind: "cancelled" };
    }

    return { kind: "failed", message: resultMessage(result) };
  }

  return { kind: "unavailable" };
}

export function directoryPickerCandidates({
  platform = process.platform,
  title = "Foregit",
  initialDirectory = process.cwd(),
} = {}) {
  const startDirectory = nonEmptyString(initialDirectory) ? initialDirectory : process.cwd();

  if (platform === "win32") {
    return [{
      command: "powershell.exe",
      args: ["-NoLogo", "-NoProfile", "-Sta", "-Command", WINDOWS_FOLDER_PICKER_SCRIPT],
    }];
  }

  if (platform === "linux") {
    return [
      {
        command: "zenity",
        args: ["--file-selection", "--directory", "--title", title, `--filename=${ensureTrailingSeparator(startDirectory)}`],
      },
      {
        command: "kdialog",
        args: ["--getexistingdirectory", startDirectory, "--title", title],
      },
    ];
  }

  return [];
}

async function isDirectory(path, statPath) {
  try {
    return (await statPath(path)).isDirectory();
  } catch {
    return false;
  }
}

function ensureTrailingSeparator(path) {
  return path.endsWith("/") || path.endsWith("\\") ? path : `${path}/`;
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function resultMessage(result) {
  if (result.error instanceof Error && result.error.message.length > 0) {
    return result.error.message;
  }
  const output = result.stderr.trim();
  if (output.length > 0) {
    return output;
  }
  return `folder selector exited with code ${String(result.code)}`;
}
