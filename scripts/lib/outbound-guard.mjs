import { Socket } from "node:net";

// Test-process boundary: accepted inbound sockets and IPC remain available,
// but no client TCP connection or fetch may leave this process.
export function denyOutboundNetwork({allowedLoopbackPorts=[]}={}) {
  if(!Array.isArray(allowedLoopbackPorts)||!allowedLoopbackPorts.every(p=>Number.isInteger(p)&&p>0&&p<65536))throw new Error('explicit loopback port allowlist required');
  const ports=new Set(allowedLoopbackPorts);let allowedSocketAttempts=0;
  const originalConnect = Socket.prototype.connect, originalFetch = globalThis.fetch;
  let socketAttempts = 0, fetchAttempts = 0;
  const connect = function (...args) {const options=typeof args[0]==='object'?args[0]:{port:args[0],host:args[1]};if(options&&['127.0.0.1','::1'].includes(options.host)&&ports.has(Number(options.port))){allowedSocketAttempts++;return Reflect.apply(originalConnect,this,args);}socketAttempts++; throw new Error("isolated host outbound TCP disabled"); };
  const fetch = async () => { fetchAttempts++; throw new Error("isolated host outbound fetch disabled"); };
  Socket.prototype.connect = connect; globalThis.fetch = fetch;
  return Object.freeze({
    snapshot: () => ({ policy: ports.size?'allow-explicit-loopback-database-only':'deny-client-tcp-and-fetch', socketAttempts, fetchAttempts,...(ports.size?{allowedSocketAttempts,allowedLoopbackPorts:[...ports]}:{}) }),
    restore() {
      if (Socket.prototype.connect === connect) Socket.prototype.connect = originalConnect;
      if (globalThis.fetch === fetch) globalThis.fetch = originalFetch;
    },
  });
}
