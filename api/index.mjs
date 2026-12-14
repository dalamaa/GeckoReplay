let serverModulePromise;

function loadServerModule() {
  if (!serverModulePromise) serverModulePromise = import('../src/server.mjs');
  return serverModulePromise;
}

export default async function handler(request, response) {
  try {
    const { handleRequest } = await loadServerModule();
    return await handleRequest(request, response);
  } catch (error) {
    console.error('GeckoReplay server initialization failed:', error instanceof Error ? error.stack || error.message : 'unknown error');
    if (!response.headersSent) {
      response.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify({ error: 'Internal server error.' }));
    }
  }
}
