import assert from "node:assert/strict";
import test from "node:test";

import { ForegitApp } from "../src/foregit-app.js";

function createOperations(calls) {
  return {
    isGitAvailable: async () => true,
    prepareLocalProject: async (options) => {
      calls.push({ kind: "prepare", options });
      return {
        directory: options.directory,
        repository: { branch: options.branch || "main" },
      };
    },
    createRemoteRepository: async (form, account) => {
      calls.push({ kind: "remote", form, account });
      return {
        provider: form.provider,
        owner: form.namespace || "lubi",
        name: form.name,
        sshUrl: "git@example.test:lubi/demo.git",
        httpsUrl: "https://example.test/lubi/demo.git",
        webUrl: "https://example.test/lubi/demo",
      };
    },
    connectAndPushRepository: async (options) => {
      calls.push({ kind: "push", options });
      return {
        directory: options.directory,
        branch: options.branch,
      };
    },
  };
}

test("remote-only creation does not initialize or inspect a local project", async () => {
  const calls = [];
  const app = new ForegitApp({}, { operations: createOperations(calls) });
  app.repository.name = "demo";
  app.repository.namespace = "lubi";

  await app.createRepository();

  assert.deepEqual(calls.map(({ kind }) => kind), ["remote"]);
  assert.equal(app.status.tone, "success");
  assert.match(app.status.message, /https:\/\/example\.test\/lubi\/demo/);
});

test("local creation prepares files, creates a remote, and pushes through the selected transport", async () => {
  const calls = [];
  const app = new ForegitApp({}, { operations: createOperations(calls) });
  Object.assign(app.repository, {
    mode: "local",
    name: "demo",
    namespace: "lubi",
    directory: "/projects/demo",
    transport: "https",
    readme: "yes",
    gitignoreTemplate: "node",
  });

  await app.createRepository();

  assert.deepEqual(calls.map(({ kind }) => kind), ["prepare", "remote", "push"]);
  assert.equal(calls[0].options.directory, "/projects/demo");
  assert.equal(calls[0].options.readme, true);
  assert.equal(calls[0].options.gitignoreTemplate, "node");
  assert.equal(calls[2].options.remoteUrl, "https://example.test/lubi/demo.git");
  assert.equal(calls[2].options.remoteName, "origin");
});

test("publishing only replaces an existing remote after the explicit choice", async () => {
  const calls = [];
  const app = new ForegitApp({}, { operations: createOperations(calls) });
  Object.assign(app.publish, {
    name: "demo",
    namespace: "lubi",
    directory: "/projects/demo",
    branch: "release",
    remoteName: "upstream",
    replaceRemote: "yes",
    commitChanges: "yes",
  });

  await app.publishProject();

  assert.deepEqual(calls.map(({ kind }) => kind), ["prepare", "remote", "push"]);
  assert.equal(calls[0].options.branch, "release");
  assert.equal(calls[0].options.commitChanges, true);
  assert.equal(calls[2].options.remoteName, "upstream");
  assert.equal(calls[2].options.replaceRemote, true);
});

test("account tokens are masked by the GUI and stay out of the repository form", () => {
  const app = new ForegitApp({});
  app.activeTab = "accounts";
  app.accounts.provider = "gitea";
  app.accounts.gitea.token = "token-for-this-session";

  const tokenItem = app.getFocusItems().find((item) => item.id === "accounts.gitea.token");
  assert.equal(tokenItem.sensitive, true);
  assert.equal("token" in app.repository, false);
  assert.equal("token" in app.publish, false);
});

test("GitHub CLI sign-in configures its Git credential helper after authentication", async () => {
  const calls = [];
  const app = new ForegitApp({}, {
    operations: {
      commandExists: async (command) => {
        calls.push({ kind: "available", command });
        return true;
      },
      runInteractive: async (command, args) => {
        calls.push({ kind: "interactive", command, args });
        return { command, args, code: 0, stdout: "", stderr: "", error: null };
      },
      runCaptured: async (command, args) => {
        calls.push({ kind: "captured", command, args });
        return { command, args, code: 0, stdout: "", stderr: "", error: null };
      },
    },
  });
  app.queueRender = async () => {
    calls.push({ kind: "render" });
  };

  await app.startSshLogin("github");

  assert.deepEqual(calls, [
    { kind: "available", command: "gh" },
    {
      kind: "interactive",
      command: "gh",
      args: ["auth", "login", "--hostname", "github.com", "--web", "--git-protocol", "ssh"],
    },
    { kind: "captured", command: "gh", args: ["auth", "setup-git", "--hostname", "github.com"] },
    { kind: "render" },
  ]);
  assert.equal(app.status.tone, "success");
  assert.match(app.status.message, /GitHub CLI sign-in and Git credential setup completed/);
});

test("accounts expose CLI sign-out for CLI providers and token clearing for API providers", () => {
  const app = new ForegitApp({});
  app.activeTab = "accounts";

  app.accounts.provider = "github";
  assert.deepEqual(
    app.getFocusItems().filter((item) => item.kind === "action").map((item) => item.id),
    ["accounts.github.login", "accounts.github.status", "accounts.github.logout"],
  );

  app.accounts.provider = "gitea";
  assert.deepEqual(
    app.getFocusItems().filter((item) => item.kind === "action").map((item) => item.id),
    ["accounts.verify", "accounts.clearToken"],
  );
});

test("CLI sign-out updates the visible account state", async () => {
  const calls = [];
  const app = new ForegitApp({}, {
    operations: {
      commandExists: async () => true,
      runInteractive: async (command, args) => {
        calls.push({ command, args });
        return { command, args, code: 0, stdout: "", stderr: "", error: null };
      },
    },
  });
  app.queueRender = async () => undefined;

  await app.logoutSystemAccount("gitlab");

  assert.deepEqual(calls, [{
    command: "glab",
    args: ["auth", "logout", "--hostname", "gitlab.com"],
  }]);
  assert.equal(app.accountStates.gitlab.kind, "disconnected");
  assert.match(app.status.message, /Signed out of the GitLab CLI on this system/);
});

test("clearing an API token leaves the account configuration but removes its session credential", async () => {
  const app = new ForegitApp({});
  app.activeTab = "accounts";
  app.accounts.provider = "gitea";
  app.accounts.gitea.serverUrl = "https://git.example.test";
  app.accounts.gitea.token = "session-token";

  await app.clearSessionToken();

  assert.equal(app.accounts.gitea.serverUrl, "https://git.example.test");
  assert.equal(app.accounts.gitea.token, "");
  assert.match(app.getAccountStatePresentation().message, /No session token/);
});
