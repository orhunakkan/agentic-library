/**
 * A request as srvx hands it to the app, with `ip`, its socket's address. `requestIp` takes a request's `X-Real-IP` only
 * when that address is a trusted proxy (TRUSTED_PROXIES, 127.0.0.1 and ::1 by default).
 */
export function fromAddress<R extends Request>(request: R, ip: string): R {
  return Object.defineProperty(request, 'ip', { value: ip, enumerable: true })
}

/** A request that came through a reverse proxy on this machine, so its `X-Real-IP` names the client. */
export function viaProxy<R extends Request>(request: R): R {
  return fromAddress(request, '127.0.0.1')
}
