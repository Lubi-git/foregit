import { mkdir } from "node:fs/promises";
import path from "node:path";

import { commandExists, runCaptured } from "./commands.js";
import { createStarterFiles } from "./starter-files.js";

export async function isGitAvailable(dependencies = {}) {
  return (dependencies.commandExists ?? commandExists)("git");
}

export async function inspectLocalRepository(directory, dependencies = {}) {
  const target = path.resolve(directory);
  const run = dependencies.run ?? runCaptured;
  const inside = await runGit(run, target, ["rev-parse", "--is-inside-work-tree"]);

  if (inside.code !== 0 || inside.stdout.trim() !== "true") {
    return {
      directory: target,
      isGitRepository: false,
      root: null,
      branch: null,
      hasCommit: false,
      remotes: [],
      hasChanges: false,
    };
  }

  const [rootResult, branchResult, headResult, remoteResult, statusResult] = await Promise.all([
    runGit(run, target, ["rev-parse", "--show-toplevel"]),
    runGit(run, target, ["branch", "--show-current"]),
    runGit(run, target, ["rev-parse", "--verify", "HEAD"]),
    runGit(run, target, ["remote"]),
    runGit(run, target, ["status", "--porcelain"]),
  ]);
  const root = rootResult.code === 0 ? rootResult.stdout.trim() : target;
  const remoteNames = remoteResult.code === 0
    ? remoteResult.stdout.split(/\r?\n/).map((value) => value.trim()).filter(Boolean)
    : [];
  const remoteUrls = await Promise.all(
    remoteNames.map(async (name) => {
      const result = await runGit(run, root, ["remote", "get-url", name]);
      return { name, url: result.code === 0 ? result.stdout.trim() : "" };
    }),
  );

  return {
    directory: target,
    isGitRepository: true,
    root,
    branch: branchResult.code === 0 && branchResult.stdout.trim().length > 0
      ? branchResult.stdout.trim()
      : null,
    hasCommit: headResult.code === 0,
    remotes: remoteUrls,
    hasChanges: statusResult.code === 0 && statusResult.stdout.trim().length > 0,
  };
}

export async function prepareLocalProject(options, dependencies = {}) {
  const translate = dependencies.translate ?? defaultTranslate;
  const run = dependencies.run ?? runCaptured;
  const target = path.resolve(options.directory);
  await mkdir(target, { recursive: true });

  const before = await inspectLocalRepository(target, { run });
  let initialized = false;
  if (!before.isGitRepository) {
    if (options.initializeIfNeeded === false) {
      throw new Error(translate("error.notGitRepository"));
    }
    await requireGitSuccess(run, target, ["init"], translate);
    initialized = true;
  }

  const repository = await inspectLocalRepository(target, { run });
  const root = repository.root ?? target;
  const starterFiles = await createStarterFiles(
    {
      directory: root,
      projectName: options.projectName,
      readme: options.readme,
      gitignoreTemplate: options.gitignoreTemplate,
      licenseId: options.licenseId,
      licenseYear: options.licenseYear,
      licenseHolder: options.licenseHolder,
    },
    translate,
  );
  const afterFiles = await inspectLocalRepository(root, { run });
  const shouldCommit = !afterFiles.hasCommit || options.commitChanges === true;
  let committed = false;

  if (afterFiles.hasChanges && shouldCommit) {
    await requireGitSuccess(run, root, ["add", "--all"], translate);
    const staged = await runGit(run, root, ["diff", "--cached", "--quiet"]);
    if (staged.code === 1) {
      await requireGitSuccess(
        run,
        root,
        ["commit", "-m", options.commitMessage || translate("git.initialCommit")],
        translate,
      );
      committed = true;
    } else if (staged.code !== 0) {
      throw gitFailure(staged, translate);
    }
  }

  const afterCommit = await inspectLocalRepository(root, { run });
  if (!afterCommit.hasCommit) {
    throw new Error(translate("error.noCommitToPublish"));
  }

  const branch = options.branch || afterCommit.branch || "main";
  if (afterCommit.branch !== branch) {
    await requireGitSuccess(run, root, ["branch", "-M", branch], translate);
  }

  return {
    directory: root,
    initialized,
    committed,
    starterFiles,
    repository: await inspectLocalRepository(root, { run }),
  };
}

export async function connectAndPushRepository(options, dependencies = {}) {
  const translate = dependencies.translate ?? defaultTranslate;
  const run = dependencies.run ?? runCaptured;
  const repository = await inspectLocalRepository(options.directory, { run });
  if (!repository.isGitRepository || !repository.root) {
    throw new Error(translate("error.notGitRepository"));
  }
  if (!repository.hasCommit) {
    throw new Error(translate("error.noCommitToPublish"));
  }

  const remoteName = String(options.remoteName || "origin").trim();
  if (!isValidRemoteName(remoteName)) {
    throw new Error(translate("error.validRemoteName"));
  }
  const remoteUrl = String(options.remoteUrl || "").trim();
  if (remoteUrl.length === 0) {
    throw new Error(translate("error.remoteUrlRequired"));
  }

  const existing = repository.remotes.find((remote) => remote.name === remoteName);
  if (existing !== undefined) {
    if (options.replaceRemote !== true) {
      throw new Error(translate("error.remoteAlreadyExists", { remote: remoteName }));
    }
    await requireGitSuccess(run, repository.root, ["remote", "set-url", remoteName, remoteUrl], translate);
  } else {
    await requireGitSuccess(run, repository.root, ["remote", "add", remoteName, remoteUrl], translate);
  }

  const branch = options.branch || repository.branch || "main";
  await requireGitSuccess(run, repository.root, ["push", "--set-upstream", remoteName, branch], translate);
  return {
    directory: repository.root,
    branch,
    remoteName,
    remoteUrl,
    replacedRemote: existing !== undefined,
  };
}

export function describeLocalRepository(repository, translate = defaultTranslate) {
  if (!repository.isGitRepository) {
    return translate("git.notRepository");
  }

  const branch = repository.branch ?? translate("git.noBranch");
  const remotes = repository.remotes.length === 0
    ? translate("git.noRemotes")
    : repository.remotes.map((remote) => `${remote.name}: ${remote.url}`).join(", ");
  const changes = repository.hasChanges ? translate("git.uncommitted") : translate("git.clean");
  return `${repository.root} · ${branch} · ${changes} · ${remotes}`;
}

async function runGit(run, cwd, args) {
  return run("git", args, { cwd });
}

async function requireGitSuccess(run, cwd, args, translate) {
  const result = await runGit(run, cwd, args);
  if (result.code !== 0) {
    throw gitFailure(result, translate);
  }
  return result;
}

function gitFailure(result, translate) {
  const output = [result.stderr, result.stdout].filter(Boolean).join("\n").trim();
  const args = Array.isArray(result.args) ? result.args : [];
  if (result.error !== null && result.error !== undefined) {
    return new Error(translate("error.commandStart", { command: "git", error: result.error.message }));
  }
  return new Error(
    output.length > 0
      ? `${translate("error.gitCommand", { command: `git ${args.join(" ")}`, code: result.code })}\n${output}`
      : translate("error.gitCommand", { command: `git ${args.join(" ")}`, code: result.code }),
  );
}

function isValidRemoteName(value) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

function defaultTranslate(key, values = {}) {
  const messages = {
    "error.validGitignore": "Select a valid .gitignore template.",
    "error.notGitRepository": "The selected directory is not a Git repository.",
    "error.noCommitToPublish": "Create or commit at least one file before publishing.",
    "error.validRemoteName": "The remote name is invalid.",
    "error.remoteUrlRequired": "A remote URL is required.",
    "error.remoteAlreadyExists": "The remote {remote} already exists. Choose replacement explicitly to continue.",
    "error.commandStart": "{command} could not start: {error}",
    "error.gitCommand": "{command} exited with code {code}.",
    "git.initialCommit": "Initial commit",
    "git.notRepository": "Not a Git repository yet.",
    "git.noBranch": "no branch",
    "git.noRemotes": "no remotes",
    "git.uncommitted": "uncommitted changes",
    "git.clean": "clean working tree",
  };
  return (messages[key] ?? key).replace(/\{([A-Za-z0-9_]+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
}
