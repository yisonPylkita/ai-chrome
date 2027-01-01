const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { contextForProfile, profileRoots } = require("./profile.cjs");
const { hasLiveOwners, isProcessAlive } = require("./lifecycle.cjs");

const dayMs = 24 * 60 * 60 * 1000;
const autoIntervalMs = 24 * 60 * 60 * 1000;
const defaultMaxAgeDays = 30;
const freshLockMs = 60000;

function parseDays(raw) {
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) {
    throw new Error(`Invalid days value: ${raw}`);
  }
  const value = Number(raw);
  if (!(value > 0)) {
    throw new Error(`Days value must be positive: ${raw}`);
  }
  return value;
}

function listDirectories(directory) {
  try {
    return fs
      .readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function latestMtime(file) {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

function latestDirectoryMtime(directory) {
  let latest = latestMtime(directory);
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return latest;
  }
  for (const entry of entries) {
    latest = Math.max(latest, latestMtime(path.join(directory, entry.name)));
  }
  return latest;
}

function directorySize(directory) {
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch {
    return total;
  }
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      total += directorySize(target);
    } else {
      try {
        total += fs.statSync(target).size;
      } catch {}
    }
  }
  return total;
}

function readMeta(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data && typeof data.workspace === "string" ? data : null;
  } catch {
    return null;
  }
}

function inferWorkspace(cacheDir) {
  let entries;
  try {
    entries = fs.readdirSync(cacheDir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(cacheDir, entry.name), "utf8"));
      if (typeof data?.workspace === "string") return data.workspace;
    } catch {}
  }
  return null;
}

function activityFor(context, dataDir) {
  let latest = 0;
  for (const file of [
    dataDir,
    context.metaPath,
    context.userDataDir,
    context.stateDir,
    context.logPath,
    path.join(context.stateDir, "lifecycle.json"),
    context.windowPath,
    context.cacheDir,
  ]) {
    latest = Math.max(latest, latestMtime(file));
  }
  latest = Math.max(latest, latestDirectoryMtime(context.stateDir));
  latest = Math.max(latest, latestDirectoryMtime(context.cacheDir));
  return latest;
}

function hasFreshLock(context) {
  const now = Date.now();
  for (const lock of [
    context.lockPath,
    path.join(context.stateDir, "lifecycle.lock"),
    path.join(context.stateDir, "reaper.lock"),
  ]) {
    const mtime = latestMtime(lock);
    if (mtime > 0 && now - mtime < freshLockMs) return true;
  }
  return false;
}

function hasLiveReaper(context) {
  let entries;
  try {
    entries = fs.readdirSync(context.stateDir);
  } catch {
    return false;
  }
  for (const name of entries) {
    if (!/^reaper-.*\.pid$/.test(name)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(context.stateDir, name), "utf8"));
      if (isProcessAlive(data.pid, data.process_start)) return true;
    } catch {}
  }
  return false;
}

async function profileBusy(context) {
  if (hasLiveOwners(context)) return true;
  if (hasFreshLock(context)) return true;
  if (hasLiveReaper(context)) return true;
  const { fetchVersion } = require("./browser.cjs");
  if (await fetchVersion(context, 300)) return true;
  return false;
}

async function pruneProfiles({ olderThanDays = defaultMaxAgeDays, dryRun = false } = {}) {
  const roots = profileRoots();
  const keys = new Set([
    ...listDirectories(roots.profilesDataRoot),
    ...listDirectories(roots.profilesStateRoot),
    ...listDirectories(roots.cacheRoot),
  ]);
  const now = Date.now();
  const olderThanMs = olderThanDays * dayMs;
  const pruned = [];
  let freedBytes = 0;

  for (const key of [...keys].sort()) {
    const dataDir = path.join(roots.profilesDataRoot, key);
    const stateDir = path.join(roots.profilesStateRoot, key);
    const cacheDir = path.join(roots.cacheRoot, key);
    const hasProfile = fs.existsSync(dataDir);
    const meta = hasProfile ? readMeta(path.join(dataDir, "meta.json")) : null;
    const workspace = meta?.workspace || inferWorkspace(cacheDir);
    const context = contextForProfile(key, workspace || "");
    if (await profileBusy(context)) continue;

    const activity = activityFor(context, dataDir);
    const workspaceMissing = workspace
      ? !fs.existsSync(workspace)
      : hasProfile;
    const tooOld = activity > 0 && now - activity > olderThanMs;
    if (!workspaceMissing && !tooOld) continue;

    const freed = directorySize(dataDir) + directorySize(stateDir) + directorySize(cacheDir);
    const reason = workspaceMissing ? "missing-workspace" : "stale";
    if (!dryRun) {
      const { stopProfile } = require("./lifecycle.cjs");
      try {
        await stopProfile(context);
      } catch {}
      fs.rmSync(dataDir, { recursive: true, force: true });
      fs.rmSync(stateDir, { recursive: true, force: true });
      fs.rmSync(cacheDir, { recursive: true, force: true });
    }
    freedBytes += freed;
    pruned.push({
      key,
      workspace: workspace || null,
      reason,
      profile: hasProfile,
      freed_bytes: freed,
    });
  }

  return {
    dry_run: dryRun,
    older_than_days: olderThanDays,
    pruned,
    freed_bytes: freedBytes,
  };
}

async function autoPrune() {
  const roots = profileRoots();
  const stamp = path.join(path.dirname(roots.profilesStateRoot), "prune.json");
  const now = Date.now();
  try {
    const previous = JSON.parse(fs.readFileSync(stamp, "utf8"));
    if (now - previous.last_run < autoIntervalMs) return null;
  } catch {}
  const configured = process.env.AI_CHROME_PRUNE_DAYS;
  const olderThanDays = configured ? parseDays(configured) : defaultMaxAgeDays;
  try {
    return await pruneProfiles({ olderThanDays, dryRun: false });
  } finally {
    try {
      fs.mkdirSync(path.dirname(stamp), { recursive: true, mode: 0o700 });
      const temporary = `${stamp}.${process.pid}`;
      fs.writeFileSync(temporary, `${JSON.stringify({ last_run: Date.now() })}\n`, { mode: 0o600 });
      fs.renameSync(temporary, stamp);
    } catch {}
  }
}

async function runPrune(args) {
  const { values } = parseArgs({
    args,
    options: {
      "dry-run": { type: "boolean" },
      "older-than": { type: "string" },
    },
  });
  const configured = process.env.AI_CHROME_PRUNE_DAYS;
  const olderThanDays =
    values["older-than"] !== undefined
      ? parseDays(values["older-than"])
      : configured
        ? parseDays(configured)
        : defaultMaxAgeDays;
  return pruneProfiles({ olderThanDays, dryRun: Boolean(values["dry-run"]) });
}

module.exports = { autoPrune, pruneProfiles, runPrune };
