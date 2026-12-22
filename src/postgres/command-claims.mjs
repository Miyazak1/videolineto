import { demand } from "../domain.mjs";
// One business command namespace across implemented business operation families.
export async function claimCommand(tx, spaceId, projectId, commandId, family) {
  demand(["saveObjectVersion", "adoptConfiguration", "resolveAdoption", "createBusinessTask", "reserveExternalIntent"].includes(family), "invalid_command", "unknown command family");
  const inserted = await tx.query("INSERT INTO media_core.command_claims VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING command_id",
    [spaceId, projectId, commandId, family]);
  const claim = (await tx.query("SELECT family FROM media_core.command_claims WHERE space_id=$1 AND project_id=$2 AND command_id=$3",
    [spaceId, projectId, commandId])).rows[0];
  demand(claim?.family === family, "command_conflict", "command family conflict");
  return inserted.rowCount === 1;
}
