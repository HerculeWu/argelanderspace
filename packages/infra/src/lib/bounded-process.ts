/**
 * A child process under limits, without the TeX toolchain's machinery: spawned without a shell, with exactly the
 * environment it is given, a time limit that kills it, a cap on what is kept of each output stream (everything is still
 * read to the end, a child that is not read would block), standard input written once, and an abort signal that kills it.
 * What the child is, which arguments it may have and what its answer means are the caller's (the server's research-script
 * runner, sci-skills-alignment ticket 03); this only runs it and says how it ended. `runTexProcess` is a different
 * function with its own rules (process groups, a merged environment) and is not changed by this one.
 */
import { spawn } from "node:child_process";

export interface BoundedProcessOptions {
  command: string;
  args: readonly string[];
  cwd: string;
  /** The whole environment of the child (nothing is merged in from this process). */
  env: Record<string, string>;
  /** Text written to standard input and then closed (default: nothing, closed at once). */
  stdin?: string | undefined;
  timeoutMs: number;
  /** Bytes kept of each of stdout and stderr; the rest is read and dropped. */
  maxOutputBytes: number;
  signal?: AbortSignal | undefined;
}

export interface BoundedProcessExit {
  /** Null when the child was killed (a timeout or an abort) or ended by a signal. */
  exitCode: number | null;
  signal: string | null;
  stdout: Buffer;
  stderr: Buffer;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  timedOut: boolean;
  interrupted: boolean;
  durationMs: number;
}

/** The child could not be started at all; `code` is the system's code when there is one. */
export interface BoundedProcessNotStarted {
  spawnError: string;
  code?: string | undefined;
  durationMs: number;
}

export function runBoundedProcess(
  options: BoundedProcessOptions
): Promise<BoundedProcessExit | BoundedProcessNotStarted> {
  const started = performance.now();
  const elapsed = () => performance.now() - started;
  return new Promise((done) => {
    if (options.signal?.aborted) {
      done({
        exitCode: null,
        signal: null,
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        stdoutTruncated: false,
        stderrTruncated: false,
        timedOut: false,
        interrupted: true,
        durationMs: 0,
      });
      return;
    }
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(options.command, [...options.args], {
        cwd: options.cwd,
        env: options.env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        shell: false,
      });
    } catch (e) {
      done({
        spawnError: e instanceof Error ? e.message : String(e),
        code: codeOf(e),
        durationMs: elapsed(),
      });
      return;
    }
    const kept = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
    const size = { stdout: 0, stderr: 0 };
    const truncated = { stdout: false, stderr: false };
    const keep = (stream: "stdout" | "stderr") => (chunk: Buffer) => {
      const room = options.maxOutputBytes - size[stream];
      if (room > 0) {
        kept[stream].push(room >= chunk.length ? chunk : chunk.subarray(0, room));
        size[stream] += Math.min(room, chunk.length);
      }
      if (chunk.length > room) truncated[stream] = true;
    };
    child.stdout?.on("data", keep("stdout"));
    child.stderr?.on("data", keep("stderr"));
    let timedOut = false;
    let interrupted = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, options.timeoutMs);
    const abort = () => {
      interrupted = true;
      child.kill("SIGKILL");
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    let finished = false;
    const finish = (outcome: BoundedProcessExit | BoundedProcessNotStarted) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abort);
      done(outcome);
    };
    child.on("error", (e) => {
      if (child.pid === undefined)
        finish({ spawnError: e.message, code: codeOf(e), durationMs: elapsed() });
    });
    child.on("close", (code, signal) =>
      finish({
        exitCode: timedOut || interrupted ? null : code,
        signal,
        stdout: Buffer.concat(kept.stdout),
        stderr: Buffer.concat(kept.stderr),
        stdoutTruncated: truncated.stdout,
        stderrTruncated: truncated.stderr,
        timedOut,
        interrupted,
        durationMs: elapsed(),
      })
    );
    // A child that ends before reading its input closes the pipe: not an error of ours.
    child.stdin?.on("error", () => {});
    child.stdin?.end(options.stdin ?? "");
  });
}

function codeOf(e: unknown): string | undefined {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : undefined;
}
