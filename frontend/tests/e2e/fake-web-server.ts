import { randomUUID } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

import { workReplies } from "./one-screen-fixtures";
import { TriageServer } from "../fixtures/triage-server";

/** The policy the workspace's own server sends (guard.py); web-page.test.ts compares the two where both are here. */
export const CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; " +
  "font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors 'none'";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};
const TICKETS = "com.roadlake.sidekick/decisionTickets";
const STATUS: Record<string, number> = {
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  validation_error: 422,
};
const WRITES = /^(?!get_|list_|search$|poll_)/;

type Json = Record<string, unknown>;

/**
 * A made-up stand-in for the workspace's own server: the built page with the real headers, sign-in with a one-time code
 * and a cookie, and the tool addresses over the made-up triage run (triage-server.ts) and Work's canned answers. It holds
 * the page to what the real one asks for: the origin, the page's own header, JSON, and the key in a header. It is not the
 * real server, whose own tests hold that to the same shapes.
 */
export class FakeWebServer {
  readonly triage: TriageServer;
  /** The code that signs in next; spent by it. */
  code: string | undefined = "BCDFGHJKLMNP";
  /** Every request is cut off without an answer. */
  unreachable = false;
  /** The next decision is carried out and its answer lost. */
  loseNextDecision = false;
  /** The next decision meets a session that has just ended. */
  endAtNextDecision = false;
  /** What a request did wrong by the real server's rules. */
  readonly faults: string[] = [];
  readonly tools: { name: string; args: Json; key: string | undefined }[] = [];
  /** Work's canned answers, by tool: a test puts another in the place of one that Claude has changed. */
  readonly work: Record<string, unknown> = { ...workReplies };
  /** What the page says is open: the report it sent last, or none. */
  openView: Json | undefined;
  private readonly sessions = new Set<string>();
  private readonly server: Server;

  constructor(
    private readonly build: string,
    run: ConstructorParameters<typeof TriageServer>[0] = "ready",
  ) {
    this.triage = new TriageServer(run);
    this.server = createServer((request, response) => {
      this.answer(request, response).catch((error: unknown) => {
        this.faults.push(String(error));
        response.destroy();
      });
    });
  }

  async start(): Promise<string> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, "127.0.0.1", resolve),
    );
    return this.origin;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  get origin(): string {
    const { port } = this.server.address() as AddressInfo;
    return `http://127.0.0.1:${port}`;
  }

  /** The owner ended the session somewhere else, or it is too old. */
  endSessions() {
    this.sessions.clear();
  }

  private async answer(request: IncomingMessage, response: ServerResponse) {
    if (this.unreachable) return void request.socket.destroy();
    const { pathname } = new URL(request.url ?? "/", this.origin);
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString();
    if (request.method === "GET" && pathname !== "/session")
      return this.file(pathname, response);
    this.check(request, text);
    const body = text ? (JSON.parse(text) as Json) : {};
    if (pathname === "/session") return this.session(request, body, response);
    if (pathname === "/session/open-view") {
      if (!this.signedIn(request))
        return this.refuse(response, 401, "unauthorized");
      this.openView = request.method === "PUT" ? body : undefined;
      return this.send(response, 204);
    }
    return this.tool(request, pathname.replace("/tools/", ""), body, response);
  }

  /** What the real server refuses a request for. */
  private check({ method, url, headers }: IncomingMessage, body: string) {
    const fault = (what: string) =>
      this.faults.push(`${method} ${url}: ${what}`);
    if (method === "GET") return;
    if (headers.origin !== this.origin) fault("origin");
    if (headers["sec-fetch-site"] !== "same-origin") fault("sec-fetch-site");
    if (!headers["x-sidekick-web"]) fault("x-sidekick-web");
    if (body && headers["content-type"] !== "application/json")
      fault("content-type");
  }

  private send(response: ServerResponse, status: number, body?: object) {
    response.writeHead(status, {
      "content-security-policy": CONTENT_SECURITY_POLICY,
      "cache-control": "no-store",
      "content-type":
        status < 400 ? "application/json" : "application/problem+json",
    });
    response.end(body ? JSON.stringify(body) : undefined);
  }

  private refuse(
    response: ServerResponse,
    status: number,
    code: string,
    more = {},
  ) {
    this.send(response, status, { type: "about:blank", status, code, ...more });
  }

  private file(pathname: string, response: ServerResponse) {
    const name = pathname === "/" ? "index.html" : pathname.slice(1);
    const file = path.join(this.build, name);
    if (!file.startsWith(this.build) || !existsSync(file))
      return this.refuse(response, 404, "not_found");
    response.writeHead(200, {
      "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "content-security-policy": CONTENT_SECURITY_POLICY,
      "x-content-type-options": "nosniff",
    });
    response.end(readFileSync(file));
  }

  private signedIn({ headers }: IncomingMessage): boolean {
    const token = /(?:^|; )sidekick=([^;]+)/.exec(headers.cookie ?? "")?.[1];
    return token !== undefined && this.sessions.has(token);
  }

  private session(
    request: IncomingMessage,
    body: Json,
    response: ServerResponse,
  ) {
    const signedIn = {
      api_version: "web.v1",
      signed_in: true,
      expires_at: "2027-02-01T10:00:00Z",
    };
    if (request.method === "GET")
      return this.signedIn(request)
        ? this.send(response, 200, signedIn)
        : this.refuse(response, 401, "unauthorized");
    if (request.method === "DELETE") {
      this.endSessions();
      return this.send(response, 204);
    }
    if (this.code === undefined || body.code !== this.code)
      return this.refuse(response, 401, "unauthorized");
    this.code = undefined;
    const token = randomUUID();
    this.sessions.add(token);
    response.setHeader(
      "set-cookie",
      `sidekick=${token}; HttpOnly; SameSite=Strict; Path=/`,
    );
    return this.send(response, 200, signedIn);
  }

  private async tool(
    request: IncomingMessage,
    name: string,
    body: Json,
    response: ServerResponse,
  ) {
    const deciding = /triage/.test(name) && WRITES.test(name);
    if (deciding && this.endAtNextDecision) {
      this.endAtNextDecision = false;
      this.endSessions();
    }
    if (!this.signedIn(request))
      return this.refuse(response, 401, "unauthorized");
    const key = request.headers["idempotency-key"] as string | undefined;
    if ("idempotency_key" in body) this.faults.push(`${name}: key in the body`);
    if (WRITES.test(name) && !key) this.faults.push(`${name}: no key`);
    this.tools.push({ name, args: body, key });
    const args = key ? { ...body, idempotency_key: key } : body;
    const canned = /triage|poll_changes/.test(name)
      ? undefined
      : (this.work[name] as { structuredContent: Json } | undefined);
    const result: Awaited<ReturnType<TriageServer["handle"]>> =
      canned ?? (await this.triage.handle(name, args));
    if (deciding && this.loseNextDecision) {
      this.loseNextDecision = false;
      return void request.socket.destroy();
    }
    const structured = (result.structuredContent ?? {}) as Json;
    if (result.isError) {
      const { code = "internal_error", ...more } = structured;
      return this.refuse(
        response,
        STATUS[String(code)] ?? 500,
        String(code),
        more,
      );
    }
    const tickets = result._meta?.[TICKETS];
    return this.send(response, 200, {
      api_version: "web.v1",
      tool: name,
      structured,
      ...(tickets ? { tickets } : {}),
    });
  }
}
