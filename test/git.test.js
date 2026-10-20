import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runCaptured } from "../src/commands.js";
import {
  connectAndPushRepository,
  inspectLocalRepository,
  prepareLocalProject,
} from "../src/git.js";

const translate = (key, values = {}) => {
  const messages = {
    "git.initialCommit": "Initial commit",
    "error.noCommitToPublish": "Create or commit at least one file before publishing.",
    "error.remoteAlreadyExists": "Remote already exists.",
  };
  return messages[key] ?? key.replace(/\{([A-Za-z0-9_]+)\}/g, (_, name) => values[name] ?? "");
};

function gitRunner(command, args, options = {}) {
  return runCaptured(command, args, {
    ...options,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Foregit Tests",
      GIT_AUTHOR_EMAIL: "foregit-tests@example.invalid",
      GIT_COMMITTER_NAME: "Foregit Tests",
      GIT_COMMITTER_EMAIL: "foregit-tests@example.invalid",
    },
  });
}

test("prepares a local project, commits starters, and publishes it safely", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "foregit-git-"));
  const project = path.join(workspace, "project with spaces");
  const remote = path.join(workspace, "remote.git");

  try {
    const bare = await gitRunner("git", ["init", "--bare", remote]);
    assert.equal(bare.code, 0);

    const prepared = await prepareLocalProject(
      {
        directory: project,
        projectName: "project with spaces",
        initializeIfNeeded: true,
        readme: true,
        gitignoreTemplate: "general",
        licenseId: "mit",
        licenseYear: "2026",
        licenseHolder: "Foregit",
        commitChanges: false,
        branch: "main",
      },
      { run: gitRunner, translate },
    );

    assert.equal(prepared.initialized, true);
    assert.equal(prepared.committed, true);
    assert.equal(prepared.repository.branch, "main");

    const published = await connectAndPushRepository(
      {
        directory: project,
        remoteName: "origin",
        remoteUrl: remote,
        branch: "main",
      },
      { run: gitRunner, translate },
    );

    assert.equal(published.remoteName, "origin");
    const inspected = await inspectLocalRepository(project, { run: gitRunner });
    assert.deepEqual(inspected.remotes, [{ name: "origin", url: remote }]);
    const remoteHead = await gitRunner("git", ["--git-dir", remote, "rev-parse", "main"]);
    assert.equal(remoteHead.code, 0);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("does not replace an existing remote without explicit confirmation", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "foregit-git-"));
  const project = path.join(workspace, "project");

  try {
    await prepareLocalProject(
      {
        directory: project,
        projectName: "project",
        initializeIfNeeded: true,
        readme: true,
        gitignoreTemplate: "none",
        licenseId: "none",
        commitChanges: false,
        branch: "main",
      },
      { run: gitRunner, translate },
    );
    const added = await gitRunner("git", ["remote", "add", "origin", "https://example.invalid/old.git"], { cwd: project });
    assert.equal(added.code, 0);

    await assert.rejects(
      connectAndPushRepository(
        {
          directory: project,
          remoteName: "origin",
          remoteUrl: "https://example.invalid/new.git",
          branch: "main",
          replaceRemote: false,
        },
        { run: gitRunner, translate },
      ),
      /Remote already exists/,
    );
    const url = await gitRunner("git", ["remote", "get-url", "origin"], { cwd: project });
    assert.equal(url.stdout.trim(), "https://example.invalid/old.git");
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
