#!/usr/bin/env node
/* eslint-disable */
// Remembers which source files the built app came from, so the launcher knows when the build
// is still good and when Siren was updated and has to be built again.
//
//   npm run build   → builds, then runs this file to save the stamp

"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const STAMP = path.join(".next", "siren-build.txt");
// Everything the build reads. Playbooks are not here: they are loaded fresh while Siren runs.
const INPUTS = ["src", "public", "next.config.mjs", "postcss.config.mjs", "tsconfig.json", "package.json"];

function filesIn(full) {
  if (!fs.existsSync(full)) return [];
  if (!fs.statSync(full).isDirectory()) return [full];
  return fs
    .readdirSync(full)
    .sort()
    .flatMap((name) => filesIn(path.join(full, name)));
}

/** One short code for the contents of every source file. Line endings don't count. */
function fingerprint(root) {
  const hash = crypto.createHash("sha256");
  for (const file of INPUTS.flatMap((entry) => filesIn(path.join(root, entry)))) {
    hash.update(path.relative(root, file).replace(/\\/g, "/") + "\n");
    hash.update(fs.readFileSync(file, "latin1").replace(/\r\n/g, "\n"), "latin1");
  }
  return hash.digest("hex");
}

function isFresh(root) {
  try {
    if (!fs.existsSync(path.join(root, ".next", "BUILD_ID"))) return false;
    return fs.readFileSync(path.join(root, STAMP), "utf8").trim() === fingerprint(root);
  } catch {
    return false;
  }
}

function save(root) {
  fs.writeFileSync(path.join(root, STAMP), `${fingerprint(root)}\n`);
}

module.exports = { fingerprint, isFresh, save };

if (require.main === module) save(path.resolve(__dirname, ".."));
