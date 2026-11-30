export function assertSameOriginApiRequests(requestOrigins, frontendOrigin) {
  if (!requestOrigins.length || requestOrigins.some((requestOrigin) => requestOrigin !== frontendOrigin)) {
    throw new Error('Frontend API requests must use the same-origin /api/v1 proxy.');
  }
}
