import {AsyncTransactions} from '../async-transactions.mjs';
import {demand,digest} from '../domain.mjs';
import {encodeRecoveryCursor,decodeRecoveryCursor} from './recovery-cursor.mjs';
const uuid=v=>demand(typeof v==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),'invalid_input','UUID required');
export function normalizeConflictRequest(view,input){
 const keys=view==='operations'?['projectId','limit','cursor']:view==='evidence'?['projectId','operationId','limit','cursor']:[];
 demand(keys.length&&input&&Object.getPrototypeOf(input)===Object.prototype&&Object.keys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k)),'invalid_input','fixed conflict page required');
 demand(typeof input.projectId==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(input.projectId),'invalid_input','project required');
 if(view==='evidence')uuid(input.operationId);
 demand(Number.isInteger(input.limit)&&input.limit>=1&&input.limit<=50&&(input.cursor===null||typeof input.cursor==='string'&&input.cursor.length>0&&input.cursor.length<=4096),'invalid_input','bounded page required');
 return {...input,...(view==='evidence'?{operationId:input.operationId.toLowerCase()}:{} )};
}
// Human read-only metadata; neither account triage rights nor host tool grants suffice.
export class PostgresProjectConflicts{
 #tx;#authenticate;#authorize;#key;
 constructor(pool,{authenticate,authorize,cursorKey}={}){
  if(typeof authenticate!=='function'||typeof authorize!=='function')throw new TypeError('trusted human identity and project policy required');
  this.#tx=new AsyncTransactions(pool);this.#authenticate=authenticate;this.#authorize=authorize;this.#key=Buffer.isBuffer(cursorKey)?Buffer.from(cursorKey):null;
 }
 async #read(handle,input,view){
  const r=normalizeConflictRequest(view,input),resolved=await this.#authenticate(handle);
  demand(resolved?.kind==='human'&&resolved.delegationId==null,'unsupported_identity','human project reader required');
  demand(typeof resolved.spaceId==='string'&&typeof resolved.subject==='string','access_denied','trusted scoped actor required');
  const actor={spaceId:resolved.spaceId,subject:resolved.subject,kind:'human',delegationId:null};
  return this.#tx.transaction(async tx=>{
   for(const action of ['operation.read','task.read','object.read'])demand(await this.#authorize(tx,actor,{projectId:r.projectId,action})===true,'access_denied','current project read rights required');
   await tx.query('SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR SHARE',[actor.spaceId,r.projectId]);
   const meta=await tx.query('SELECT version FROM media_core.synthetic_dispatch_meta');demand(meta.rowCount===1&&meta.rows[0].version===1,'schema_incompatible','dispatch schema required');
   if(view==='evidence'){
    const original=(await tx.query("SELECT operation_id FROM media_core.synthetic_dispatches WHERE space_id=$1 AND project_id=$2 AND operation_id=$3 AND state='conflict'",[actor.spaceId,r.projectId,r.operationId])).rows[0];
    demand(original,'access_denied','original project conflict unavailable');
   }
   demand(Buffer.isBuffer(this.#key)&&this.#key.length===32,'cursor_key_unavailable','backend conflict cursor key required');
   const binding={space:actor.spaceId,subject:actor.subject,project:r.projectId,operation:r.operationId??null,view:`project-conflict-${view}`};
   const scope=[actor.spaceId,r.projectId,...(view==='evidence'?[r.operationId]:[])];
   const from=view==='operations'?"media_core.synthetic_dispatches d WHERE d.space_id=$1 AND d.project_id=$2 AND d.state='conflict'":'media_core.synthetic_receipt_links d WHERE d.space_id=$1 AND d.project_id=$2 AND d.operation_id=$3';
   const column=view==='operations'?'operation_id':'receipt_id',index=scope.length;
   const now=Number((await tx.query('SELECT extract(epoch FROM clock_timestamp()) AS now')).rows[0].now);
   let upper,after='00000000-0000-0000-0000-000000000000',expires=now+300;
   if(r.cursor){const c=decodeRecoveryCursor(this.#key,r.cursor);demand(c&&digest(c.binding)===digest(binding)&&typeof c.expires==='number'&&c.expires>now,'invalid_cursor','expired or wrong conflict cursor');uuid(c.upper);uuid(c.after);upper=c.upper;after=c.after;expires=c.expires;}
   else upper=(await tx.query(`SELECT d.${column} AS id FROM ${from} ORDER BY d.${column} DESC LIMIT 1`,scope)).rows[0]?.id;
   if(!upper)return {entries:[],nextCursor:null};
   const selection=view==='operations'?'d.operation_id AS id,d.step_id,d.generation':`d.receipt_id AS id,
    (SELECT r.payload->>'status' FROM media_core.synthetic_receipts r WHERE (r.space_id,r.receipt_id)=(d.space_id,d.receipt_id)) AS status,
    EXISTS(SELECT 1 FROM media_core.synthetic_receipt_variants v WHERE (v.space_id,v.receipt_id)=(d.space_id,d.receipt_id)) AS has_variants`;
   const rows=(await tx.query(`SELECT ${selection} FROM ${from} AND d.${column}>$${index+1} AND d.${column}<=$${index+2} ORDER BY d.${column} LIMIT $${index+3}`,[...scope,after,upper,r.limit+1])).rows;
   const entries=rows.slice(0,r.limit).map(row=>view==='operations'?{operationId:row.id,stepId:row.step_id,generation:row.generation,state:'conflict',businessApplied:false}:{receiptId:row.id,status:row.status,hasVariants:row.has_variants,businessApplied:false});
   return {entries,nextCursor:rows.length>r.limit?encodeRecoveryCursor(this.#key,{binding,upper,after:rows[r.limit-1].id,expires}):null};
  });
 }
 listConflicts(handle,input){return this.#read(handle,input,'operations');}
 listEvidence(handle,input){return this.#read(handle,input,'evidence');}
}
