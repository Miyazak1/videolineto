import { demand } from "./domain.mjs";
import { MediaService } from "./service.mjs";
export { AccessAuthority } from "./access.mjs";

// Explicit trusted adapters. A production login/Agent adapter must supply
// real backend-issued handles; no deployment-owner fallback exists here.
export function createApplication({ store, authority, authenticateUi }) {
  demand(authority && typeof authenticateUi === "function", "invalid_adapter", "缺少可信身份接入");
  const service = new MediaService(store, { authority, recover: false });
  return Object.freeze({
    async executeUi(request, command, input) {
      const actor = await authenticateUi(request);
      authority.requireHuman(actor);
      return service.execute(actor, command, input);
    },
    executeTool(command, input, execution) {
      execution?.signal?.throwIfAborted();
      const actor = authority.forAgent(execution?.agent);
      return service.execute(actor, command, input);
    },
    close() { service.close(); },
  });
}
