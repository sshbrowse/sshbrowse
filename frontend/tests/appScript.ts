import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";
import { parse, print } from "svelte/compiler";

// Run component actions and event registrations without mounting the desktop UI.
function instanceScript(path: string) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const { instance } = parse(source, { modern: true });
  assert.ok(instance, `missing instance script in ${path}`);
  return instance.content.body;
}

const statements = instanceScript("../src/App.svelte");

export function appActions(...names: string[]) {
  return actionsFor(statements, names);
}

export function terminalPaneActions(...names: string[]) {
  return actionsFor(instanceScript("../src/lib/TerminalPane.svelte"), names);
}

function actionsFor(body: typeof statements, names: string[]) {
  const actions = names.map((name) => {
    const action = body.find((node) => node.type === "FunctionDeclaration" && node.id?.name === name);
    assert.ok(action, `missing component action ${name}`);
    return print(action).code;
  });
  return new vm.Script(stripTypeScriptTypes(actions.join("\n")));
}

export function updateListeners() {
  const mount = statements
    .filter((node) => node.type === "ExpressionStatement")
    .map((node) => node.expression)
    .filter((node) => node.type === "CallExpression")
    .find((node) => node.callee.type === "Identifier" && node.callee.name === "onMount");
  const setup = mount?.arguments[0];
  assert.ok(setup?.type === "ArrowFunctionExpression" && setup.body.type === "BlockStatement", "missing App onMount");
  const listeners = setup.body.body.filter((node) => node.type === "VariableDeclaration" &&
    node.declarations.some(({ id }) => id.type === "Identifier" && id.name.startsWith("offUpdate")));
  return new vm.Script(stripTypeScriptTypes(listeners.map((node) => print(node).code).join("\n")));
}
