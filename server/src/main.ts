import { createAeroShuttleServer } from './server.js';

const port = Number(process.env.PORT) || 2567;
const server = createAeroShuttleServer(port);

console.info(
  `[AeroShuttle Server] Listening on http://0.0.0.0:${server.port} (static client: ${
    server.staticClientDir ?? 'disabled - API/WS only'
  })`,
);

const shutdown = async () => {
  await server.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
