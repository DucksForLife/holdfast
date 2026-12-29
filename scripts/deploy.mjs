// Builds the public sites and pushes them to the gh-pages branch.
// It writes the commit with a separate index, so your working copy stays as it is.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
execFileSync(process.execPath, [path.join(root, "scripts", "build.mjs")], { stdio: "inherit" });
const temp = mkdtempSync(path.join(os.tmpdir(), "holdfast-"));
const git = (...args) => execFileSync("git", args, {
  cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"],
  env: { ...process.env, GIT_INDEX_FILE: path.join(temp, "index"), GIT_WORK_TREE: path.join(root, "dist", "pages"), GIT_DIR: path.join(root, ".git") },
}).trim();
try {
  git("add", "--all", "--force", ".");
  const tree = git("write-tree");
  const source = git("rev-parse", "--short", "HEAD");
  let parent = [];
  try { parent = ["-p", git("rev-parse", "--verify", "--quiet", "refs/heads/gh-pages")]; } catch { /* First deploy. */ }
  const commit = git("commit-tree", tree, ...parent, "-m", `Deploy ${source}`);
  git("update-ref", "refs/heads/gh-pages", commit);
  git("push", "origin", "gh-pages");
  console.log(`Pushed ${commit.slice(0, 8)} to gh-pages.`);
} finally {
  rmSync(temp, { recursive: true, force: true });
}
