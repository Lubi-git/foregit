const providers = Object.freeze({
  github: {
    label: "GitHub",
    command: "gh",
    visibility: ["private", "public", "internal"],
    connection: "cli",
  },
  bitbucket: {
    label: "Bitbucket",
    visibility: ["private", "public"],
    connection: "api",
  },
  beanstalk: {
    label: "Beanstalk",
    visibility: ["private"],
    connection: "api",
  },
  gitlab: {
    label: "GitLab",
    command: "glab",
    visibility: ["private", "public", "internal"],
    connection: "cli",
  },
  gitea: {
    label: "Gitea",
    visibility: ["private", "public"],
    connection: "api",
  },
});

const visibilities = Object.freeze([
  { id: "private", label: "Private" },
  { id: "public", label: "Public" },
  { id: "internal", label: "Internal" },
]);

export function getProviderOptions() {
  return Object.entries(providers).map(([id, provider]) => ({ id, label: provider.label }));
}

export function getVisibilityOptions(provider = "github", translate = defaultTranslate) {
  if (typeof provider === "function") {
    translate = provider;
    provider = "github";
  }
  const allowed = providers[provider]?.visibility ?? [];
  return visibilities.filter((visibility) => allowed.includes(visibility.id)).map((visibility) => ({
    ...visibility,
    label: translate(`visibility.${visibility.id}`),
  }));
}

export function getProvider(provider) {
  return providers[provider] ?? null;
}

export function isCliProvider(provider) {
  return providers[provider]?.connection === "cli";
}

export function validateRepositoryForm(form, translate = defaultTranslate) {
  const errors = [];
  const name = String(form.name ?? "").trim();
  const namespace = String(form.namespace ?? "").trim();
  const provider = form.provider;
  const visibility = form.visibility;

  if (!(provider in providers)) {
    errors.push(translate("error.validProvider"));
  }

  if (!isValidPathSegment(name)) {
    errors.push(translate("error.validName"));
  }

  if (namespace.length > 0 && !isValidNamespace(namespace)) {
    errors.push(translate("error.validNamespace"));
  }

  if (namespace.includes("/") && isValidNamespace(namespace) && provider !== "gitlab") {
    errors.push(translate("error.singleNamespace"));
  }

  if (!providers[provider]?.visibility.includes(visibility)) {
    errors.push(translate("error.validVisibility"));
  }

  return errors;
}

export function buildCreateRepositoryCommand(form, translate = defaultTranslate) {
  const errors = validateRepositoryForm(form, translate);

  if (errors.length > 0) {
    throw new Error(errors.join(" "));
  }

  const name = String(form.name).trim();
  const namespace = String(form.namespace ?? "").trim();
  const description = String(form.description ?? "").trim();
  const target = namespace.length === 0 ? name : `${namespace}/${name}`;
  const visibilityFlag = `--${form.visibility}`;

  if (form.provider === "github") {
    const args = ["repo", "create", target, visibilityFlag];

    if (description.length > 0) {
      args.push("--description", description);
    }

    return { command: providers.github.command, args };
  }

  if (form.provider !== "gitlab") {
    throw new Error(translate("error.providerUsesApi"));
  }

  const args = ["repo", "create", target, visibilityFlag, "--skipGitInit"];

  if (description.length > 0) {
    args.push("--description", description);
  }

  return { command: providers.gitlab.command, args };
}

export function buildSshLoginCommand(provider, translate = defaultTranslate) {
  if (provider === "github") {
    return {
      command: providers.github.command,
      args: ["auth", "login", "--hostname", "github.com", "--web", "--git-protocol", "ssh"],
    };
  }

  if (provider === "gitlab") {
    return {
      command: providers.gitlab.command,
      args: [
        "auth",
        "login",
        "--hostname",
        "gitlab.com",
        "--web",
        "--git-protocol",
        "ssh",
        "--setup-git-credential-helper",
      ],
    };
  }

  throw new Error(translate("error.validProvider"));
}

export function buildGitCredentialSetupCommand(provider, translate = defaultTranslate) {
  if (provider === "github") {
    return { command: providers.github.command, args: ["auth", "setup-git", "--hostname", "github.com"] };
  }

  if (provider === "gitlab") {
    return null;
  }

  throw new Error(translate("error.validProvider"));
}

export function buildLogoutCommand(provider, translate = defaultTranslate) {
  if (provider === "github") {
    return { command: providers.github.command, args: ["auth", "logout", "--hostname", "github.com"] };
  }

  if (provider === "gitlab") {
    return { command: providers.gitlab.command, args: ["auth", "logout", "--hostname", "gitlab.com"] };
  }

  throw new Error(translate("error.validProvider"));
}

export function buildAuthStatusCommand(provider, translate = defaultTranslate) {
  if (provider === "github") {
    return { command: providers.github.command, args: ["auth", "status", "--active", "--hostname", "github.com"] };
  }

  if (provider === "gitlab") {
    return { command: providers.gitlab.command, args: ["auth", "status", "--hostname", "gitlab.com"] };
  }

  throw new Error(translate("error.validProvider"));
}

function isValidNamespace(value) {
  return value.split("/").every(isValidPathSegment);
}

function isValidPathSegment(value) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) && value !== "." && value !== "..";
}

function defaultTranslate(key) {
  const messages = {
    "visibility.private": "Private",
    "visibility.public": "Public",
    "visibility.internal": "Internal",
    "error.validProvider": "Select a valid provider.",
    "error.validName": "The name may only use letters, numbers, periods, hyphens, and underscores.",
    "error.validNamespace": "The namespace contains an invalid path.",
    "error.singleNamespace": "This provider requires a single account, organization, or workspace name.",
    "error.validVisibility": "Select a valid visibility.",
    "error.providerUsesApi": "This provider uses its API instead of a command-line client.",
  };
  return messages[key] ?? key;
}
