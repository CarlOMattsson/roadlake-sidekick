/**
 * App Tools (plan-kommunikation-komplett §5): tools the app itself exposes to the host, answered over
 * `tools/list` and `tools/call` from the host to the view. MCP Apps 2026-01-26 declares `appCapabilities.tools` but
 * defines no behaviour for it; the SDK (`@modelcontextprotocol/ext-apps`) implements it as `App.registerTool`. This
 * file is the Sidekick bridge's own small version. It is a Sidekick setting, SIDEKICK_MCP_APP_TOOLS (on by default;
 * `false` turns it off), which the backend writes into the app document as `<meta name="sidekick-app-tools"
 * content="on">`. Without the meta the bridge declares no tools and answers no tool request. Claude's App Tools are a
 * public preview that not every organisation has; where the host never lists them the view works as before.
 *
 * A tool here may only read or change what the view shows. It never approves, sends or writes, and everything it can
 * say, the owner can also say in chat and do with the ordinary tools.
 */

/** A tool's JSON Schema input as the host lists it. The root must be an object schema, or the host drops the view's tools. */
export type AppToolSchema = {
  type: "object";
  properties?: Record<string, unknown>;
  required?: string[];
};

/** What a tool answers: a text line the model reads, and optionally the same as data. */
export type AppToolResult = {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

export type AppTool = {
  /** Fixed name; the host's "Always allow" is per definition, so a name and schema never change at run time. */
  name: string;
  title?: string;
  description: string;
  inputSchema: AppToolSchema;
  /** MCP tool annotations: `readOnlyHint` tells the host the call changes nothing, not even what the view shows. */
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  run: (
    args: Record<string, unknown>,
  ) => AppToolResult | Promise<AppToolResult>;
};

/** The host-facing definition of a tool: everything but the code. */
export type AppToolListing = Omit<AppTool, "run">;

/** JSON-RPC codes the bridge answers with. */
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;

/** The name rule of the host: 1 to 128 characters of letters, digits, dot, underscore and hyphen. */
export const APP_TOOL_NAME = /^[A-Za-z0-9._-]{1,128}$/;

/** The host shows the name and the first line of the description, cut at this many characters. */
export const APP_TOOL_FIRST_LINE_MAX = 200;

/**
 * What is wrong with a tool's definition for the host, as short phrases (empty: fine). A definition the host cannot
 * accept makes it drop every tool of the view, so the registry refuses it instead of listing it.
 */
export function appToolProblems(tool: AppToolListing): string[] {
  const problems: string[] = [];
  if (!APP_TOOL_NAME.test(tool.name)) problems.push("name");
  if (tool.inputSchema?.type !== "object") problems.push("schema root");
  const first = tool.description.split("\n", 1)[0] ?? "";
  if (first.trim() === "" || first.length > APP_TOOL_FIRST_LINE_MAX)
    problems.push("description first line");
  return problems;
}

/** A text longer than this is cut: a tool answers a short line, never a document. */
export const APP_TOOL_TEXT_MAX_CHARS = 1_000;

/** Whether this instance lets the app expose tools. */
export function appToolsEnabled(doc: Document = document): boolean {
  return (
    doc.querySelector<HTMLMetaElement>('meta[name="sidekick-app-tools"]')
      ?.content === "on"
  );
}

/** A text result, cut at the cap. */
export function textResult(
  text: string,
  structuredContent?: Record<string, unknown>,
): AppToolResult {
  const clipped = Array.from(text).slice(0, APP_TOOL_TEXT_MAX_CHARS).join("");
  return {
    content: [{ type: "text", text: clipped }],
    ...(structuredContent ? { structuredContent } : {}),
  };
}

/** An id from the host as a short, quotable piece of text. */
export function quoted(value: unknown): string {
  const text = typeof value === "string" ? value : String(value);
  return `"${Array.from(text).slice(0, 40).join("")}"`;
}

/** The annotations of a tool that changes only what the view shows. */
export const VIEW_ONLY = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
} as const;

/** A request the bridge answers with a JSON-RPC error. */
export class AppToolRequestError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = "AppToolRequestError";
    this.code = code;
  }
}

export type AppToolRegistry = {
  /** Adds a tool; returns the function that removes it. A second tool of the same name replaces the first. */
  register: (tool: AppTool) => () => void;
  list: () => AppToolListing[];
  /** Runs a tool; rejects with an `AppToolRequestError` for an unknown name or arguments that are not an object. */
  call: (name: string, args: unknown) => Promise<AppToolResult>;
  /** Called after the set of tools changed. */
  onChange: (listener: () => void) => void;
};

export function createAppToolRegistry(): AppToolRegistry {
  const tools = new Map<string, AppTool>();
  const listeners: (() => void)[] = [];
  const changed = () => {
    for (const listener of listeners) listener();
  };
  return {
    register(tool) {
      // The host drops all tools of a view when one definition is invalid: this one is never listed.
      if (appToolProblems(tool).length > 0) return () => {};
      tools.set(tool.name, tool);
      changed();
      return () => {
        // A tool registered again under the name is not removed by the first one's cleanup.
        if (tools.get(tool.name) !== tool) return;
        tools.delete(tool.name);
        changed();
      };
    },
    list() {
      return [...tools.values()].map((tool) => ({
        name: tool.name,
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      }));
    },
    async call(name, args) {
      const tool = tools.get(name);
      if (!tool) throw new AppToolRequestError(INVALID_PARAMS, "Unknown tool");
      const given = args ?? {};
      if (typeof given !== "object" || Array.isArray(given))
        throw new AppToolRequestError(
          INVALID_PARAMS,
          "Arguments must be an object",
        );
      try {
        return await tool.run(given as Record<string, unknown>);
      } catch {
        // Nothing of the failure is passed on: the host model reads the answer.
        return { ...textResult("The tool failed."), isError: true };
      }
    },
    onChange(listener) {
      listeners.push(listener);
    },
  };
}

/** The JSON-RPC body of an answer: a result, or an error with a code and a short fixed message. */
export type AppToolReply =
  { result: object } | { error: { code: number; message: string } };

export const NO_SUCH_METHOD: AppToolReply = {
  error: { code: METHOD_NOT_FOUND, message: "Method not found" },
};

/** Answers a `tools/list` or `tools/call` from the host. Never rejects; nothing of a failure is passed on. */
export async function appToolReply(
  registry: AppToolRegistry,
  request: { method?: string; params?: Record<string, unknown> },
): Promise<AppToolReply> {
  if (request.method === "tools/list")
    return { result: { tools: registry.list() } };
  const name = request.params?.name;
  if (typeof name !== "string")
    return { error: { code: INVALID_PARAMS, message: "Invalid params" } };
  try {
    return { result: await registry.call(name, request.params?.arguments) };
  } catch (error) {
    return error instanceof AppToolRequestError
      ? { error: { code: error.code, message: error.message } }
      : { error: { code: INVALID_PARAMS, message: "Invalid params" } };
  }
}

/**
 * What the bridge holds of the probe: whether to declare tools, the registry, and the answers to the host. With
 * `enabled` false nothing is declared or registered and every `tools/*` request gets "Method not found".
 */
export function createAppToolsEndpoint(options: {
  enabled: boolean;
  send: (message: object) => void;
  /** True once the handshake is done and until teardown. */
  ready: () => boolean;
}) {
  const registry = createAppToolRegistry();
  // Tools added or removed after the handshake: the host's list is out of date until it hears this.
  registry.onChange(() => {
    if (options.enabled && options.ready())
      options.send({ method: "notifications/tools/list_changed", params: {} });
  });
  return {
    /** Merged into `appCapabilities` of ui/initialize. */
    capability: options.enabled ? { tools: { listChanged: true } } : {},
    register: (tool: AppTool) =>
      options.enabled ? registry.register(tool) : () => {},
    /** Answers a `tools/list` or `tools/call` request of the host; a notification (no id) gets no answer. */
    answer(message: {
      id?: unknown;
      method?: string;
      params?: Record<string, unknown>;
    }) {
      if (message.id === undefined || message.id === null) return;
      const id = message.id;
      const reply =
        options.enabled && options.ready()
          ? appToolReply(registry, message)
          : Promise.resolve(NO_SUCH_METHOD);
      void reply.then((body) => options.send({ id, ...body }));
    },
  };
}
