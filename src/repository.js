const providers = Object.freeze({
  github: { label: "GitHub CLI (gh)", command: "gh" },
  gitlab: { label: "GitLab CLI (glab)", command: "glab" },
});

const visibilities = Object.freeze([
  { id: "private", label: "Private" },
  { id: "public", label: "Public" },
  { id: "internal", label: "Internal" },
]);

export function getProviderOptions() {
  return Object.entries(providers).map(([id, provider]) => ({ id, label: provider.label }));
}

export function getVisibilityOptions(translate = defaultTranslate) {
  return visibilities.map((visibility) => ({
    ...visibility,
    label: translate(`visibility.${visibility.id}`),
  }));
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

  if (!visibilities.some((candidate) => candidate.id === visibility)) {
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
      args: ["auth", "login", "--web", "--git-protocol", "ssh"],
    };
  }

  if (provider === "gitlab") {
    return {
      command: providers.gitlab.command,
      args: ["auth", "login", "--web", "--git-protocol", "ssh"],
    };
  }

  throw new Error(translate("error.validProvider"));
}

export function buildAuthStatusCommand(provider, translate = defaultTranslate) {
  if (!(provider in providers)) {
    throw new Error(translate("error.validProvider"));
  }

  return { command: providers[provider].command, args: ["auth", "status"] };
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
    "error.validVisibility": "Select a valid visibility.",
  };
  return messages[key] ?? key;
}
