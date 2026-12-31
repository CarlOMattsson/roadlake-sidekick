import { execFile, spawn } from "node:child_process";
import { createServer } from "node:net";
import { resolve } from "node:path";
import { promisify } from "node:util";

// The browser workspace as the owner runs it: its own process (python -m sidekick.web) and the terminal command that
// pairs a browser, both on the test database that server-setup.ts has migrated and given its one owner.

const root = resolve(process.cwd(), "..");
const python =
  process.env.E2E_BACKEND_PYTHON ?? resolve(root, "backend/.venv/bin/python");
/** Longest wait for the process to answer. */
const START_TIMEOUT_MS = 60_000;

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const { port } = probe.address() as { port: number };
  await new Promise((done) => probe.close(done));
  return port;
}

export type WebProcess = {
  origin: string;
  /** `sidekick-companion` with these arguments; its JSON answer, or undefined when it has none. */
  terminal: <T>(...args: string[]) => Promise<T>;
  stop: () => Promise<void>;
};

export async function startWebProcess(): Promise<WebProcess> {
  const port = await freePort();
  const options = {
    // No .env stands here, so nothing of an instance on this computer is read.
    cwd: resolve(root, "backend"),
    env: {
      ...process.env,
      PYTHONPATH: resolve(root, "backend/src"),
      SIDEKICK_ENVIRONMENT: "test",
      SIDEKICK_DATABASE_URL: process.env.SIDEKICK_TEST_DATABASE_URL,
      SIDEKICK_TOKEN_PEPPER: "token-pepper-for-tests-only-12345678",
      SIDEKICK_CURSOR_SIGNING_SECRET: "session-secret-for-tests-only-123456",
      SIDEKICK_WEB_ENABLED: "true",
      SIDEKICK_WEB_PORT: String(port),
    },
  };
  const child = spawn(python, ["-m", "sidekick.web"], {
    ...options,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let log = "";
  child.stderr.on("data", (chunk: Buffer) => {
    log = (log + chunk.toString()).slice(-4000);
  });
  const stop = async () => {
    if (child.exitCode !== null) return;
    const exited = new Promise((done) => child.once("exit", done));
    child.kill("SIGTERM");
    await exited;
  };
  const until = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    const answered = await fetch(`http://127.0.0.1:${port}/`).then(
      () => true,
      () => false,
    );
    if (answered) break;
    if (child.exitCode !== null || Date.now() > until) {
      await stop();
      throw new Error(`The web workspace did not start\n${log}`);
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  return {
    // Browsers resolve every name under .localhost to this computer.
    origin: `http://sidekick.localhost:${port}`,
    terminal: async <T>(...args: string[]) => {
      const { stdout } = await promisify(execFile)(
        python,
        ["-m", "sidekick.companion.cli", ...args],
        options,
      );
      return (stdout ? JSON.parse(stdout) : undefined) as T;
    },
    stop,
  };
}
