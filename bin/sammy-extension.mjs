#!/usr/bin/env node
import { runCli } from "../src/cli.mjs";

runCli(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = Number.isInteger(code) ? code : 0;
  },
  (error) => {
    console.error(`sammy-extension: ${error.message}`);
    process.exitCode = 1;
  },
);
