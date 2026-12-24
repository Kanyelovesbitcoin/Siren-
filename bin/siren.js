#!/usr/bin/env node
/* eslint-disable */
// The front door. It checks the Node version, then hands over to launcher.js.
// Keep this file in very old JavaScript on purpose: an old Node has to be able to read it,
// so the person gets one clear sentence instead of a crash.

"use strict";

var need = [20, 9];
var have = process.versions.node.split(".").map(Number);

if (have[0] < need[0] || (have[0] === need[0] && have[1] < need[1])) {
  console.error(
    "\n  Siren needs a newer Node\n\n" +
      "  Node is the free program that runs Siren. You have version " + process.versions.node + ",\n" +
      "  and Siren needs version " + need.join(".") + " or newer.\n\n" +
      "  What to do: open https://nodejs.org, get the one marked LTS, install it,\n" +
      "  then start Siren again.\n"
  );
  process.exit(1);
}

if (process.argv[2] === "agent-check") {
  // Checks files from the terminal, without opening Siren.
  require("child_process")
    .spawn(process.execPath, [require("path").join(__dirname, "agent-check.mjs")].concat(process.argv.slice(3)), { stdio: "inherit" })
    .on("exit", function (code) { process.exit(code === null ? 1 : code); });
} else {
  require("./launcher.js");
}
