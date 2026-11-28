import assert from "node:assert/strict";
import { describe, test } from "node:test";

// The project SessionStart once pointed at hooks/ensure.sh / hooks/ensure.cmd,
// scripts that do not exist in the tree (the command exited 127). The supported
// ensure is the global hook installed by `bun apps/cli/src/cli.mjs install`, so
// the project hook files must not resurrect the dead wrapper reference.
const DEAD_ENSURE = /hooks\/ensure\.(?:sh|cmd)\b/;

function sessionStartCommands(doc) {
  const commands = [];
  for (const group of doc?.hooks?.SessionStart ?? []) {
    for (const hook of group?.hooks ?? []) {
      if (typeof hook.command === "string") commands.push(hook.command);
      if (typeof hook.commandWindows === "string") commands.push(hook.commandWindows);
    }
  }
  return commands;
}

describe("project session-start hooks", () => {
  test("the contract detects the dead ensure wrapper and spares foreign hooks", () => {
    const dead = {
      hooks: {
        SessionStart: [
          { hooks: [{ type: "command", command: "soho hook doctor --codex" }] },
          {
            hooks: [
              {
                type: "command",
                command: "\"$(git rev-parse --show-toplevel)/hooks/ensure.sh\"",
                commandWindows: "\"$(git rev-parse --show-toplevel)/hooks/ensure.cmd\"",
              },
            ],
          },
        ],
      },
    };

    const commands = sessionStartCommands(dead);
    const flagged = commands.filter((command) => DEAD_ENSURE.test(command));
    const spared = commands.filter((command) => !DEAD_ENSURE.test(command));

    assert.equal(flagged.length, 2, "both dead wrapper commands are flagged");
    assert.deepEqual(spared, ["soho hook doctor --codex"], "the foreign soho hook is not flagged");
  });
});
