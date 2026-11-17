// Starts the built app. Removes ELECTRON_RUN_AS_NODE first: the IDE's integrated terminal sets
// it, and it turns Electron into plain Node (require("electron") then returns a path).
import { spawn } from "node:child_process";
import electron from "electron";

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(String(electron), [".", ...process.argv.slice(2)], { stdio: "inherit", env });
child.on("exit", (code) => process.exit(code ?? 0));
