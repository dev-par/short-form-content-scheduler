export function isLocalRequest(request: Request) {
  const host = request.headers.get("host");
  return host !== null && /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
}

export function isLocalBrowserRequest(request: Request) {
  return isLocalRequest(request) && request.headers.get("origin") === `http://${request.headers.get("host")}`;
}
