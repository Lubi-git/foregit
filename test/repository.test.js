import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCreateRepositoryCommand,
  buildSshLoginCommand,
  validateRepositoryForm,
} from "../src/repository.js";

test("crea el comando no interactivo de GitHub", () => {
  const operation = buildCreateRepositoryCommand({
    provider: "github",
    name: "foregit",
    namespace: "lubi",
    description: "Repositorio gráfico",
    visibility: "public",
  });

  assert.deepEqual(operation, {
    command: "gh",
    args: ["repo", "create", "lubi/foregit", "--public", "--description", "Repositorio gráfico"],
  });
});

test("crea el comando remoto de GitLab sin inicializar un repositorio local", () => {
  const operation = buildCreateRepositoryCommand({
    provider: "gitlab",
    name: "foregit",
    namespace: "lubi/tools",
    description: "",
    visibility: "private",
  });

  assert.deepEqual(operation, {
    command: "glab",
    args: ["repo", "create", "lubi/tools/foregit", "--private", "--skipGitInit"],
  });
});

test("rechaza rutas y nombres peligrosos antes de crear el proceso", () => {
  const errors = validateRepositoryForm({
    provider: "github",
    name: "--help",
    namespace: "lubi/../other",
    visibility: "public",
  });

  assert.equal(errors.length, 2);
});

test("las órdenes de autenticación fijan SSH y el flujo web", () => {
  assert.deepEqual(buildSshLoginCommand("github"), {
    command: "gh",
    args: ["auth", "login", "--web", "--git-protocol", "ssh"],
  });
  assert.deepEqual(buildSshLoginCommand("gitlab"), {
    command: "glab",
    args: ["auth", "login", "--web", "--git-protocol", "ssh"],
  });
});

