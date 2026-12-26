import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

/** Runs the functions in `api/` inside `npm run dev`, the way the host will: /api/live calls GET in api/live.ts. */
export function apiFunctions(): Plugin {
  return {
    name: "api-functions",
    configureServer(server) {
      const folder = join(server.config.root, "../api");
      server.middlewares.use(async (request, response, next) => {
        const url = new URL(request.url ?? "/", "http://localhost");
        const name = /^\/api\/([a-z]+)$/.exec(url.pathname)?.[1];
        const file = join(folder, `${name}.ts`);
        if (!name || !existsSync(file)) return next();
        try {
          const chunks: Buffer[] = [];
          for await (const chunk of request) chunks.push(chunk as Buffer);
          const method = request.method ?? "GET";
          const functions = await server.ssrLoadModule(file);
          const handler = (functions[method] ?? functions.default?.fetch) as ((r: Request) => Promise<Response>) | undefined;
          const answer = handler
            ? await handler(new Request(url, { method, headers: { "Content-Type": request.headers["content-type"] ?? "" }, body: chunks.length ? Buffer.concat(chunks) : undefined }))
            : new Response(null, { status: 405 });
          response.writeHead(answer.status, Object.fromEntries(answer.headers));
          response.end(Buffer.from(await answer.arrayBuffer()));
        } catch (error) {
          next(error);
        }
      });
    },
  };
}
