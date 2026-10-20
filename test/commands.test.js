import assert from "node:assert/strict";
import test from "node:test";

import { formatCommand } from "../src/commands.js";

test("formatCommand muestra argumentos con espacios sin ejecutarlos en una shell", () => {
  assert.equal(
    formatCommand("gh", ["repo", "create", "mi repo", "--description", "un proyecto gráfico"]),
    "gh repo create 'mi repo' --description 'un proyecto gráfico'",
  );
});

