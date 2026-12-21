/**
 * Command-line maintenance tasks.
 *
 *   DATABASE_URL=postgres://… node apps/server/src/cli.ts import-seed fixtures/seed-data.json [--replace] [--settings]
 *   DATABASE_URL=pglite://./data node apps/server/src/cli.ts import-sheet "Game Tracker.xlsx" [--replace]
 *   node apps/server/src/cli.ts hash-password            (reads the password from stdin, or prompts)
 *   DATABASE_URL=postgres://… node apps/server/src/cli.ts reset-password <username>   (password from stdin, or prompts)
 *   DATABASE_URL=postgres://… node apps/server/src/cli.ts create-user <username> [--display-name "Name"]
 *   node apps/server/src/cli.ts help
 */
import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { planSeedImport, SeedParseError, type ImportPlan } from "@gt/core/server";
import { hashPassword } from "./auth/password.ts";
import { checkNewPassword, checkUsername, findUserByName, usernameKey } from "./auth/users.ts";
import { authSessions, users } from "./db/schema.ts";
import { eq } from "drizzle-orm";
import { ValidationError } from "./services/errors.ts";
import { connect } from "./db/client.ts";
import { parseSheetExport, SheetImportError, type SheetParseResult } from "./import/sheet.ts";
import { applyImportPlan, type ImportResult } from "./import/write.ts";

const HELP = `Game Tracker command line

Usage: node apps/server/src/cli.ts <command> [options]

Commands:
  import-seed <file.json> [--replace] [--settings]
      Import a seed-data.json export. By default the file is merged into your library:
      new games are added, empty fields are filled, nothing you already have is overwritten.
      --replace   Delete all games, playthroughs, completions, achievements and lookup items first.
      --settings  Also import the settings stored in the file.

  import-sheet <file.xlsx | file.csv ...> [--replace]
      Import a fresh Google Sheets export: one .xlsx file, or one .csv per tab
      (named after the tab, e.g. "Game Tracker - Backlog.csv").
      --replace   Delete all existing data first (see above).

  hash-password
      Print an APP_PASSWORD_HASH line for the .env file, so the plain password doesn't have to be stored.
      Reads the password from stdin (echo 'secret' | … hash-password), or asks for it when run in a terminal.
      Doesn't need DATABASE_URL.

  reset-password <username>
      Set a new password for an account (also the way back in if you forgot yours) and sign it out everywhere.
      Reads the password from stdin (echo 'secret' | … reset-password sam), or asks for it when run in a terminal.

  reset-2fa <username>
      Turn off two-step sign-in for an account (the way back in if the phone and the recovery codes are lost).

  create-user <username> [--display-name "Name"]
      Add another account (it's an admin; every account sees the same library for now). Password from stdin or asked for.

  help
      Show this text.

Environment:
  DATABASE_URL   postgres://user:pass@host/db, or pglite://path/to/dir (pglite://memory for a throwaway database).
`;

class CliError extends Error {}

/** Ask for a password on the terminal without echoing it. */
function promptHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  process.stderr.write(question);
  stdin.setRawMode(true);
  stdin.setEncoding("utf8");
  stdin.resume();
  return new Promise((resolvePw, reject) => {
    let buf = "";
    const done = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write("\n");
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          done();
          resolvePw(buf);
          return;
        }
        if (ch === "\u0003") {
          done();
          reject(new CliError("Cancelled."));
          return;
        }
        if (ch === "\u007f" || ch === "\b") buf = buf.slice(0, -1);
        else buf += ch;
      }
    };
    stdin.on("data", onData);
  });
}

/** The password to hash: prompted twice on a terminal, otherwise all of stdin minus the final line break. */
async function readPassword(): Promise<string> {
  if (process.stdin.isTTY) {
    const first = await promptHidden("Password: ");
    const second = await promptHidden("Repeat the password: ");
    if (first !== second) throw new CliError("The two passwords don't match.");
    return first;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

async function hashPasswordCommand(out: (s: string) => void, read: () => Promise<string>): Promise<number> {
  const password = await read();
  if (!password) throw new CliError("The password is empty. Pipe it in (echo 'secret' | … hash-password) or type it when asked.");
  out(`APP_PASSWORD_HASH=${await hashPassword(password)}`);
  process.stderr.write(
    "Put this line in your .env and remove APP_PASSWORD. In a docker-compose .env file, wrap the value in single quotes so the $ signs are kept.\n",
  );
  return 0;
}

function plural(n: number, word: string, pluralWord = `${word}s`): string {
  return `${n} ${n === 1 ? word : pluralWord}`;
}

function printResult(result: ImportResult, plan: ImportPlan, out: (s: string) => void): void {
  const c = result.created;
  out(result.mode === "replace" ? "Replaced all data." : "Merged into your library.");
  out(
    `Added ${plural(c.games, "game")}, ${plural(c.playthroughs, "playthrough")}, ${plural(c.completions, "completion")}, ` +
      `${plural(c.achievements, "achievement")} and ${plural(c.lookup, "lookup item")}; updated ${plural(result.updated.games, "game")}.`,
  );
  if (result.settingsWritten) out("Settings were imported.");
  else if (plan.settings) out("Settings in the file were not imported (use --settings).");
  out(
    `Your library now has ${result.counts.backlog} in the backlog, ${result.counts.playing} playing and ${result.counts.completed} completed.`,
  );
  if (result.skipped.length) {
    out("\nSkipped:");
    for (const s of result.skipped) out(`  - ${s}`);
  }
  if (result.warnings.length) {
    out("\nWarnings:");
    for (const w of result.warnings) out(`  - ${w}`);
  }
  if (result.nearDuplicates.length) {
    out("\nPossible duplicates (kept separate; merge or rename them in the app if they're the same game):");
    for (const d of result.nearDuplicates) out(`  - "${d.a}" and "${d.b}"`);
  }
}

function printSheetNotes(parsed: SheetParseResult, out: (s: string) => void): void {
  out(`Read tabs: ${parsed.tabs.join(", ")}.`);
  const ignored = Object.entries(parsed.ignoredColumns).filter(([, cols]) => cols && cols.length);
  if (ignored.length) {
    out("Ignored columns (computed or unknown):");
    for (const [tab, cols] of ignored) out(`  - ${tab}: ${cols!.join(", ")}`);
  }
  if (parsed.rowWarnings.length) {
    out("Notes from reading the sheet:");
    for (const w of parsed.rowWarnings) out(`  - ${w}`);
  }
  out("");
}

async function readInput(path: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await readFile(path));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    throw new CliError(code === "ENOENT" ? `File not found: ${path}` : `Couldn't read ${path}: ${(e as Error).message}`);
  }
}

async function userCommand(command: "reset-password" | "create-user", rest: string[], displayName: string | undefined, out: (s: string) => void, read: () => Promise<string>): Promise<number> {
  if (rest.length !== 1) throw new CliError(`${command} takes exactly one username.`);
  const url = process.env.DATABASE_URL;
  if (!url) throw new CliError("Set DATABASE_URL (postgres://… or pglite://path) to the app's database.");
  let username: string;
  try {
    username = checkUsername(rest[0]!);
  } catch (e) {
    if (e instanceof ValidationError) throw new CliError(e.message);
    throw e;
  }
  const handle = await connect(url);
  try {
    const existing = await findUserByName(handle.db, username);
    if (command === "reset-password" && !existing) throw new CliError(`There's no account named "${username}".`);
    if (command === "create-user" && existing) throw new CliError(`The username "${username}" is already taken.`);
    const password = await read();
    try {
      checkNewPassword(password);
    } catch (e) {
      if (e instanceof ValidationError) throw new CliError(e.message);
      throw e;
    }
    const hash = await hashPassword(password);
    if (existing) {
      await handle.db.update(users).set({ passwordHash: hash }).where(eq(users.id, existing.id));
      const gone = await handle.db.delete(authSessions).where(eq(authSessions.userId, existing.id)).returning({ id: authSessions.id });
      out(`Password changed for "${existing.username}". ${gone.length} signed-in device${gone.length === 1 ? " was" : "s were"} signed out.`);
    } else {
      await handle.db.insert(users).values({ username, usernameKey: usernameKey(username), displayName: displayName?.trim().slice(0, 40) || username, passwordHash: hash, isAdmin: true });
      out(`Created the account "${username}".`);
    }
  } finally {
    await handle.close();
  }
  return 0;
}

async function reset2faCommand(rest: string[], out: (s: string) => void): Promise<number> {
  if (rest.length !== 1) throw new CliError("reset-2fa takes exactly one username.");
  const url = process.env.DATABASE_URL;
  if (!url) throw new CliError("Set DATABASE_URL (postgres://… or pglite://path) to the app's database.");
  const handle = await connect(url);
  try {
    const existing = await findUserByName(handle.db, rest[0]!);
    if (!existing) throw new CliError(`There's no account named "${rest[0]}".`);
    if (!existing.totpEnabledAt && !existing.totpSecret) {
      out(`"${existing.username}" doesn't have two-step sign-in turned on.`);
      return 0;
    }
    await handle.db.update(users).set({ totpSecret: null, totpEnabledAt: null, recoveryCodes: null, lastTotpStep: null }).where(eq(users.id, existing.id));
    out(`Two-step sign-in is off for "${existing.username}". They can sign in with just the password and turn it on again in Settings > Profile.`);
  } finally {
    await handle.close();
  }
  return 0;
}

export async function main(
  argv: string[],
  out: (s: string) => void = console.log,
  read: () => Promise<string> = readPassword,
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      replace: { type: "boolean", default: false },
      settings: { type: "boolean", default: false },
      "display-name": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (!command || command === "help" || values.help) {
    out(HELP);
    return 0;
  }
  if (command === "hash-password") {
    if (rest.length > 0) throw new CliError("hash-password takes no arguments; pipe the password in or type it when asked.");
    return hashPasswordCommand(out, read);
  }
  if (command === "reset-2fa") return reset2faCommand(rest, out);
  if (command === "reset-password" || command === "create-user") return userCommand(command, rest, values["display-name"], out, read);
  if (command !== "import-seed" && command !== "import-sheet") {
    throw new CliError(`Unknown command "${command}". Run "help" to see the commands.`);
  }
  if (rest.length === 0) {
    throw new CliError(command === "import-seed" ? "Give the path to a seed-data.json file." : "Give the path to an .xlsx file or one or more .csv files.");
  }
  if (command === "import-seed" && rest.length > 1) throw new CliError("import-seed takes exactly one file.");
  if (command === "import-sheet" && values.settings) throw new CliError("--settings only applies to import-seed (sheet exports carry no settings).");

  const url = process.env.DATABASE_URL;
  if (!url) throw new CliError("Set DATABASE_URL (postgres://… or pglite://path) to the database to import into.");

  // Parse everything before touching the database.
  let plan: ImportPlan;
  let label: string;
  if (command === "import-seed") {
    const path = rest[0]!;
    let json: unknown;
    try {
      json = JSON.parse(new TextDecoder().decode(await readInput(path)));
    } catch (e) {
      if (e instanceof CliError) throw e;
      throw new CliError(`${path} isn't valid JSON: ${(e as Error).message}`);
    }
    plan = planSeedImport(json);
    label = basename(path);
  } else {
    const files = await Promise.all(rest.map(async (p) => ({ name: basename(p), data: await readInput(p) })));
    const parsed = await parseSheetExport(files);
    printSheetNotes(parsed, out);
    plan = planSeedImport(parsed.seed);
    label = files.length === 1 ? files[0]!.name : `${files.length} CSV files`;
  }

  const handle = await connect(url);
  try {
    const result = await applyImportPlan(handle.db, plan, {
      mode: values.replace ? "replace" : "merge",
      includeSettings: values.settings,
      source: "cli",
      label,
    });
    printResult(result, plan, out);
  } finally {
    await handle.close();
  }
  return 0;
}

const isEntry = process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isEntry) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e: unknown) => {
      const argError = String((e as { code?: unknown }).code ?? "").startsWith("ERR_PARSE_ARGS");
      const known = argError || e instanceof CliError || e instanceof SheetImportError || e instanceof SeedParseError;
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`Error: ${known ? msg : `import failed: ${msg}`}`);
      if (argError) console.error('Run "help" to see the commands and options.');
      if (!known && process.env.DEBUG && e instanceof Error) console.error(e.stack);
      process.exit(1);
    },
  );
}
