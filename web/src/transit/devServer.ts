import { existsSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { Plugin } from "vite";

/**
 * Runs the functions in `api/` inside `npm run dev`, the way the host will: /api/live calls GET in api/live.ts, and
 * everything below /api/ranked/ goes to api/ranked/index.ts.
 */
export function apiFunctions(): Plugin {
  return {
    name: "api-functions",
    configureServer(server) {
      const folder = join(server.config.root, "../api");
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
        const [, name, below] = /^\/api\/([a-z]+)(\/.*)?$/.exec(url.pathname) ?? [];
        const file = join(folder, below ? `${name}/index.ts` : `${name}.ts`);
        if (!name || !existsSync(file)) return next();
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of request) chunks.push(chunk as Buffer);
          const method = request.method ?? "GET";
          const functions = await server.ssrLoadModule(file);
          const handler = (functions[method] ?? functions.default?.fetch) as ((r: Request) => Promise<Response>) | undefined;
          const answer = handler
            ? await handler(new Request(url, { method, headers: headersOf(request), body: chunks.length ? Buffer.concat(chunks) : undefined }))
            : new Response(null, { status: 405 });
          response.statusCode = answer.status;
          for (const [header, value] of answer.headers) response.appendHeader(header, value);
          response.end(Buffer.from(await answer.arrayBuffer()));
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

/** What a function may ask about: the kind of body, who sent it, and the sign-in. */
function headersOf({ headers }: IncomingMessage): Record<string, string> {
  return { "content-type": headers["content-type"] ?? "", ...(headers.origin && { origin: headers.origin }), ...(headers.cookie && { cookie: headers.cookie }) };
}
