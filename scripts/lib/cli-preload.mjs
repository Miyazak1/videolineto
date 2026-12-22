import { denyOutboundNetwork } from "./outbound-guard.mjs";
export const network = denyOutboundNetwork({allowedLoopbackPorts:process.env.MEDIA_ALLOWED_DB_PORT? [Number(process.env.MEDIA_ALLOWED_DB_PORT)]:[]});
