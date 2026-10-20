import { runCaptured } from "./commands.js";
import {
  buildAuthStatusCommand,
  buildCreateRepositoryCommand,
  validateRepositoryForm,
} from "./repository.js";

export async function createRemoteRepository(form, account = {}, dependencies = {}) {
  const translate = dependencies.translate ?? defaultTranslate;
  const errors = validateRepositoryForm(form, translate);
  if (errors.length > 0) {
    throw new Error(errors.join(" "));
  }

  if (form.provider === "github") {
    return createGitHubRepository(form, account, dependencies, translate);
  }
  if (form.provider === "gitlab") {
    return createGitLabRepository(form, account, dependencies, translate);
  }
  if (form.provider === "bitbucket") {
    return createBitbucketRepository(form, account, dependencies, translate);
  }
  if (form.provider === "beanstalk") {
    return createBeanstalkRepository(form, account, dependencies, translate);
  }
  if (form.provider === "gitea") {
    return createGiteaRepository(form, account, dependencies, translate);
  }

  throw new Error(translate("error.validProvider"));
}

export async function checkProviderConnection(provider, account = {}, dependencies = {}) {
  const translate = dependencies.translate ?? defaultTranslate;
  const run = dependencies.run ?? runCaptured;

  if (provider === "github" || provider === "gitlab") {
    const operation = buildAuthStatusCommand(provider, translate);
    const result = await run(operation.command, operation.args, cliOptions(provider, account));
    if (result.code !== 0) {
      throw commandFailure(result, translate);
    }
    return { provider, message: commandOutput(result) || translate("status.connectionVerified") };
  }

  if (provider === "bitbucket") {
    const response = await requestJson(
      dependencies.fetch ?? fetch,
      "https://api.bitbucket.org/2.0/user",
      { headers: bitbucketHeaders(account, translate) },
      translate,
    );
    return { provider, message: response.display_name || response.nickname || translate("status.connectionVerified") };
  }

  if (provider === "beanstalk") {
    await requestJson(
      dependencies.fetch ?? fetch,
      `${beanstalkBaseUrl(account, translate)}/api/repositories.json`,
      { headers: beanstalkHeaders(account, translate) },
      translate,
    );
    return { provider, message: translate("status.connectionVerified") };
  }

  if (provider === "gitea") {
    const response = await requestJson(
      dependencies.fetch ?? fetch,
      `${giteaBaseUrl(account, translate)}/api/v1/user`,
      { headers: giteaHeaders(account, translate) },
      translate,
    );
    return { provider, message: response.login || response.full_name || translate("status.connectionVerified") };
  }

  throw new Error(translate("error.validProvider"));
}

export function getAccountFieldIds(provider) {
  if (provider === "bitbucket") {
    return ["workspace", "username", "token"];
  }
  if (provider === "beanstalk") {
    return ["account", "username", "token"];
  }
  if (provider === "gitea") {
    return ["serverUrl", "token"];
  }
  if (provider === "gitlab") {
    return [];
  }
  return [];
}

export function getRemoteUrl(remote, transport = "ssh") {
  if (transport === "https") {
    return remote.httpsUrl || remote.sshUrl || "";
  }
  return remote.sshUrl || remote.httpsUrl || "";
}

async function createGitHubRepository(form, account, dependencies, translate) {
  const run = dependencies.run ?? runCaptured;
  const owner = String(form.namespace || account.owner || "").trim() || await resolveGitHubOwner(run, translate);
  const operation = buildCreateRepositoryCommand({ ...form, namespace: owner }, translate);
  const result = await run(operation.command, operation.args);
  if (result.code !== 0) {
    throw commandFailure(result, translate);
  }
  const target = `${owner}/${String(form.name).trim()}`;
  return {
    provider: "github",
    owner,
    name: String(form.name).trim(),
    sshUrl: `git@github.com:${target}.git`,
    httpsUrl: `https://github.com/${target}.git`,
    webUrl: `https://github.com/${target}`,
  };
}

async function createGitLabRepository(form, account, dependencies, translate) {
  const run = dependencies.run ?? runCaptured;
  const host = normalizeHost(account.host || "gitlab.com", translate);
  const owner = String(form.namespace || account.namespace || "").trim() || await resolveGitLabOwner(run, host, translate);
  const operation = buildCreateRepositoryCommand({ ...form, namespace: owner }, translate);
  const result = await run(operation.command, operation.args, cliOptions("gitlab", { host }));
  if (result.code !== 0) {
    throw commandFailure(result, translate);
  }
  const target = `${owner}/${String(form.name).trim()}`;
  return {
    provider: "gitlab",
    owner,
    name: String(form.name).trim(),
    sshUrl: `git@${host}:${target}.git`,
    httpsUrl: `https://${host}/${target}.git`,
    webUrl: `https://${host}/${target}`,
  };
}

async function createBitbucketRepository(form, account, dependencies, translate) {
  const workspace = String(form.namespace || account.workspace || "").trim();
  if (!isSingleNamespace(workspace)) {
    throw new Error(translate(workspace.length === 0 ? "error.workspaceRequired" : "error.validWorkspace"));
  }
  const name = String(form.name).trim();
  const payload = {
    scm: "git",
    name,
    description: String(form.description || "").trim(),
    is_private: form.visibility !== "public",
  };
  if (String(account.project || "").trim().length > 0) {
    payload.project = { key: String(account.project).trim() };
  }
  const response = await requestJson(
    dependencies.fetch ?? fetch,
    `https://api.bitbucket.org/2.0/repositories/${encodeURIComponent(workspace)}/${encodeURIComponent(name)}`,
    {
      method: "POST",
      headers: bitbucketHeaders(account, translate),
      body: JSON.stringify(payload),
    },
    translate,
  );
  return {
    provider: "bitbucket",
    owner: workspace,
    name: response.name || name,
    sshUrl: findCloneUrl(response, "ssh"),
    httpsUrl: findCloneUrl(response, "https"),
    webUrl: response.links?.html?.href || "",
  };
}

async function createBeanstalkRepository(form, account, dependencies, translate) {
  const name = String(form.name).trim();
  const response = await requestJson(
    dependencies.fetch ?? fetch,
    `${beanstalkBaseUrl(account, translate)}/api/repositories.json`,
    {
      method: "POST",
      headers: beanstalkHeaders(account, translate),
      body: JSON.stringify({
        repository: {
          type_id: "git",
          name,
          title: name,
          description: String(form.description || "").trim(),
          default_branch: String(form.defaultBranch || "main").trim(),
        },
      }),
    },
    translate,
  );
  const repository = response.repository ?? response;
  return {
    provider: "beanstalk",
    owner: String(account.account || "").trim(),
    name: repository.name || name,
    sshUrl: repository.repository_url || "",
    httpsUrl: repository.repository_url_https || "",
    webUrl: "",
  };
}

async function createGiteaRepository(form, account, dependencies, translate) {
  const baseUrl = giteaBaseUrl(account, translate);
  const owner = String(form.namespace || "").trim();
  if (owner.includes("/")) {
    throw new Error(translate("error.giteaOwner"));
  }
  const name = String(form.name).trim();
  const endpoint = owner.length > 0
    ? `${baseUrl}/api/v1/orgs/${encodeURIComponent(owner)}/repos`
    : `${baseUrl}/api/v1/user/repos`;
  const response = await requestJson(
    dependencies.fetch ?? fetch,
    endpoint,
    {
      method: "POST",
      headers: giteaHeaders(account, translate),
      body: JSON.stringify({
        name,
        description: String(form.description || "").trim(),
        private: form.visibility !== "public",
        auto_init: false,
        default_branch: String(form.defaultBranch || "main").trim(),
      }),
    },
    translate,
  );
  return {
    provider: "gitea",
    owner: response.owner?.login || owner,
    name: response.name || name,
    sshUrl: response.ssh_url || "",
    httpsUrl: response.clone_url || "",
    webUrl: response.html_url || "",
  };
}

async function resolveGitHubOwner(run, translate) {
  const result = await run("gh", ["api", "user", "--jq", ".login"]);
  if (result.code !== 0 || result.stdout.trim().length === 0) {
    throw commandFailure(result, translate);
  }
  return result.stdout.trim();
}

async function resolveGitLabOwner(run, host, translate) {
  const result = await run("glab", ["api", "user", "--jq", ".username"], cliOptions("gitlab", { host }));
  if (result.code !== 0 || result.stdout.trim().length === 0) {
    throw commandFailure(result, translate);
  }
  return result.stdout.trim();
}

function cliOptions(provider, account) {
  if (provider !== "gitlab" || !account.host || account.host === "gitlab.com") {
    return undefined;
  }
  return { env: { ...process.env, GITLAB_HOST: account.host } };
}

function bitbucketHeaders(account, translate) {
  const token = requireValue(account.token, "error.bitbucketToken", translate);
  const username = String(account.username || "").trim();
  const authorization = account.authMode === "bearer"
    ? `Bearer ${token}`
    : `Basic ${Buffer.from(`${username}:${token}`, "utf8").toString("base64")}`;
  if (account.authMode !== "bearer" && username.length === 0) {
    throw new Error(translate("error.bitbucketUsername"));
  }
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    Authorization: authorization,
  };
}

function beanstalkHeaders(account, translate) {
  const username = String(account.username || "").trim();
  const token = String(account.token || "").trim();
  if (username.length === 0 || token.length === 0) {
    throw new Error(translate("error.beanstalkCredentials"));
  }
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    "User-Agent": "foregit",
    Authorization: `Basic ${Buffer.from(`${username}:${token}`, "utf8").toString("base64")}`,
  };
}

function giteaHeaders(account, translate) {
  const token = String(account.token || "").trim();
  if (token.length === 0) {
    throw new Error(translate("error.giteaToken"));
  }
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    Authorization: `token ${token}`,
  };
}

function beanstalkBaseUrl(account, translate) {
  const value = String(account.account || "").trim();
  if (value.length === 0) {
    throw new Error(translate("error.beanstalkAccount"));
  }
  if (/^https:\/\//i.test(value)) {
    return value.replace(/\/+$/, "");
  }
  return `https://${value}.beanstalkapp.com`;
}

function giteaBaseUrl(account, translate) {
  const value = String(account.serverUrl || "").trim();
  if (!/^https?:\/\//i.test(value)) {
    throw new Error(translate("error.giteaServer"));
  }
  return value.replace(/\/+$/, "");
}

function normalizeHost(value, translate) {
  const host = String(value).trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  if (host.length === 0 || /[\s/]/.test(host)) {
    throw new Error(translate("error.gitlabHost"));
  }
  return host;
}

function findCloneUrl(response, name) {
  return response.links?.clone?.find((entry) => entry.name === name)?.href || "";
}

function isSingleNamespace(value) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

async function requestJson(fetchImpl, url, init, translate) {
  let response;
  try {
    response = await fetchImpl(url, init);
  } catch (error) {
    throw new Error(translate("error.networkRequest", { error: error.message }));
  }
  const text = await response.text();
  let body = {};
  if (text.length > 0) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { message: text };
    }
  }
  if (!response.ok) {
    const message = body.message || body.error?.message || body.error || text || response.statusText;
    throw new Error(translate("error.providerRequest", { status: response.status, message }));
  }
  return body;
}

function requireValue(value, key, translate) {
  const normalized = String(value || "").trim();
  if (normalized.length === 0) {
    throw new Error(translate(key));
  }
  return normalized;
}

function commandFailure(result, translate) {
  const output = commandOutput(result);
  if (result.error !== null && result.error !== undefined) {
    return new Error(translate("error.commandStart", { command: result.command, error: result.error.message }));
  }
  return new Error(
    output.length > 0
      ? `${translate("error.commandExit", { command: result.command, code: result.code })}\n${output}`
      : translate("error.commandExit", { command: result.command, code: result.code }),
  );
}

function commandOutput(result) {
  return [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
}

function defaultTranslate(key, values = {}) {
  const messages = {
    "error.validProvider": "Select a valid provider.",
    "error.commandStart": "{command} could not start: {error}",
    "error.commandExit": "{command} exited with code {code}.",
    "error.workspaceRequired": "A Bitbucket workspace is required.",
    "error.validWorkspace": "Enter a valid Bitbucket workspace name.",
    "error.bitbucketToken": "A Bitbucket API token is required.",
    "error.bitbucketUsername": "A Bitbucket account email is required for basic authentication.",
    "error.beanstalkCredentials": "Beanstalk username and access token are required.",
    "error.beanstalkAccount": "A Beanstalk account name or URL is required.",
    "error.giteaToken": "A Gitea access token is required.",
    "error.giteaServer": "Enter a complete Gitea server URL, including https://.",
    "error.giteaOwner": "A Gitea organization must be a single name.",
    "error.gitlabHost": "Enter a valid GitLab host name.",
    "error.networkRequest": "Network request failed: {error}",
    "error.providerRequest": "Provider request failed ({status}): {message}",
    "status.connectionVerified": "Connection verified.",
  };
  return (messages[key] ?? key).replace(/\{([A-Za-z0-9_]+)\}/g, (_, name) => String(values[name] ?? `{${name}}`));
}
