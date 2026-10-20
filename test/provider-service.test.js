import assert from "node:assert/strict";
import test from "node:test";

import {
  checkProviderConnection,
  createRemoteRepository,
  getRemoteUrl,
} from "../src/provider-service.js";

const translate = (key, values = {}) => {
  const messages = {
    "error.commandStart": "{command} could not start: {error}",
    "error.commandExit": "{command} exited with code {code}.",
    "status.connectionVerified": "Connection verified.",
  };
  return (messages[key] ?? key).replace(/\{([A-Za-z0-9_]+)\}/g, (_, name) => values[name] ?? "");
};

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: "Test response",
    text: async () => JSON.stringify(body),
  };
}

function successfulCommand(command, args) {
  return Promise.resolve({ command, args, code: 0, stdout: "", stderr: "", error: null });
}

test("creates a GitHub remote through gh and resolves the account owner", async () => {
  const calls = [];
  const remote = await createRemoteRepository(
    {
      provider: "github",
      name: "foregit",
      namespace: "",
      description: "A test repository",
      visibility: "private",
    },
    {},
    {
      translate,
      run: async (command, args) => {
        calls.push({ command, args });
        if (args[0] === "api") {
          return { command, args, code: 0, stdout: "lubi\n", stderr: "", error: null };
        }
        return successfulCommand(command, args);
      },
    },
  );

  assert.deepEqual(calls, [
    { command: "gh", args: ["api", "user", "--jq", ".login"] },
    {
      command: "gh",
      args: ["repo", "create", "lubi/foregit", "--private", "--description", "A test repository"],
    },
  ]);
  assert.equal(remote.sshUrl, "git@github.com:lubi/foregit.git");
});

test("creates Bitbucket, Beanstalk, and Gitea remotes through their APIs", async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init });
    if (url.includes("bitbucket.org")) {
      return response({
        name: "foregit",
        links: {
          html: { href: "https://bitbucket.org/workspace/foregit" },
          clone: [
            { name: "https", href: "https://bitbucket.org/workspace/foregit.git" },
            { name: "ssh", href: "git@bitbucket.org:workspace/foregit.git" },
          ],
        },
      });
    }
    if (url.includes("beanstalkapp.com")) {
      return response({ repository: { name: "foregit", repository_url: "git@team.beanstalkapp.com:/foregit.git" } });
    }
    return response({
      name: "foregit",
      ssh_url: "git@git.example.test:owner/foregit.git",
      clone_url: "https://git.example.test/owner/foregit.git",
      html_url: "https://git.example.test/owner/foregit",
    });
  };

  const common = { name: "foregit", description: "Test", visibility: "private", defaultBranch: "main" };
  const bitbucket = await createRemoteRepository(
    { ...common, provider: "bitbucket", namespace: "workspace" },
    { username: "user@example.test", token: "secret" },
    { translate, fetch },
  );
  const beanstalk = await createRemoteRepository(
    { ...common, provider: "beanstalk", namespace: "" },
    { account: "team", username: "lubi", token: "secret" },
    { translate, fetch },
  );
  const gitea = await createRemoteRepository(
    { ...common, provider: "gitea", namespace: "owner" },
    { serverUrl: "https://git.example.test", token: "secret" },
    { translate, fetch },
  );

  assert.equal(bitbucket.sshUrl, "git@bitbucket.org:workspace/foregit.git");
  assert.equal(beanstalk.sshUrl, "git@team.beanstalkapp.com:/foregit.git");
  assert.equal(gitea.sshUrl, "git@git.example.test:owner/foregit.git");
  assert.equal(getRemoteUrl(bitbucket, "https"), "https://bitbucket.org/workspace/foregit.git");
  assert.match(calls[0].init.headers.Authorization, /^Basic /);
  assert.match(calls[1].init.headers.Authorization, /^Basic /);
  assert.equal(calls[2].init.headers.Authorization, "token secret");
});

test("checks API-backed provider connections without retaining credentials", async () => {
  const result = await checkProviderConnection(
    "gitea",
    { serverUrl: "https://git.example.test", token: "ephemeral" },
    {
      translate,
      fetch: async () => response({ login: "lubi" }),
    },
  );

  assert.deepEqual(result, { provider: "gitea", message: "lubi" });
});
