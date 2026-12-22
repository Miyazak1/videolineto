import {AsyncTransactions} from '../async-transactions.mjs';
import {demand,digest} from '../domain.mjs';
import {encodeRecoveryCursor,decodeRecoveryCursor} from './recovery-cursor.mjs';
import {evaluateFixedApplication} from './fact-application.mjs';
const uuid=v=>demand(typeof v==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),'invalid_input','UUID required');
export function normalizeDecisionPage(r){
 const keys=['projectId','view','limit','cursor'];
 demand(r&&Object.getPrototypeOf(r)===Object.prototype&&Object.keys(r).length===4&&keys.every(k=>Object.hasOwn(r,k)),'invalid_input','fixed decision page required');
 demand(typeof r.projectId==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(r.projectId)&&['all','attention'].includes(r.view)&&Number.isInteger(r.limit)&&r.limit>=1&&r.limit<=50&&(r.cursor===null||typeof r.cursor==='string'&&r.cursor.length>0&&r.cursor.length<=4096),'invalid_input','bounded decision page required');return {...r};
}
export class PostgresApplicationDecisions{
 #tx;#authenticate;#authorize;#key;
 constructor(pool,{authenticate,authorize,cursorKey}={}){if(typeof authenticate!=='function'||typeof authorize!=='function')throw new TypeError('trusted human identity and project policy required');this.#tx=new AsyncTransactions(pool);this.#authenticate=authenticate;this.#authorize=authorize;this.#key=Buffer.isBuffer(cursorKey)?Buffer.from(cursorKey):null;}
 async list(handle,input){
  const r=normalizeDecisionPage(input),identity=await this.#authenticate(handle);
  demand(identity?.kind==='human'&&identity.delegationId==null,'unsupported_identity','human reader required');
  const actor={spaceId:identity.spaceId,subject:identity.subject,kind:'human',delegationId:null};
  return this.#tx.transaction(tx=>this.listAuthenticated(tx,actor,r));
 }
 async listAuthenticated(tx,actor,input){
   const r=normalizeDecisionPage(input);demand(actor?.kind==='human'&&actor.delegationId==null,'unsupported_identity','human reader required');
   for(const action of ['operation.read','task.read','object.read'])demand(await this.#authorize(tx,actor,{projectId:r.projectId,action})===true,'access_denied','current project read rights required');
   await tx.query('SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR SHARE',[actor.spaceId,r.projectId]);
   demand(Buffer.isBuffer(this.#key)&&this.#key.length===32,'cursor_key_unavailable','backend cursor key required');
   const scope=[actor.spaceId,r.projectId],binding={space:actor.spaceId,subject:actor.subject,project:r.projectId,view:`application-decisions-${r.view}`};
   const now=Number((await tx.query('SELECT extract(epoch FROM clock_timestamp()) AS now')).rows[0].now);let upper,after='00000000-0000-0000-0000-000000000000',expires=now+300;
   if(r.cursor){const c=decodeRecoveryCursor(this.#key,r.cursor);demand(c&&digest(c.binding)===digest(binding)&&Number.isFinite(c.expires)&&c.expires>now,'invalid_cursor','expired or wrong decision cursor');uuid(c.upper);uuid(c.after);upper=c.upper;after=c.after;expires=c.expires;}
   else upper=(await tx.query('SELECT command_id FROM media_core.fact_application_attempts WHERE space_id=$1 AND project_id=$2 ORDER BY command_id DESC LIMIT 1',scope)).rows[0]?.command_id;
   if(!upper)return {entries:[],nextCursor:null};
   const rows=(await tx.query('SELECT command_id,operation_id,receipt_id,decision FROM media_core.fact_application_attempts WHERE space_id=$1 AND project_id=$2 AND command_id>$3 AND command_id<=$4 ORDER BY command_id LIMIT $5',[...scope,after,upper,r.limit+1])).rows;
   const entries=[];for(const row of rows.slice(0,r.limit)){
    const result=(await tx.query('SELECT receipt_id FROM media_core.synthetic_applications WHERE space_id=$1 AND project_id=$2 AND operation_id=$3',[...scope,row.operation_id])).rows[0];
    const context=await evaluateFixedApplication(tx,{spaceId:actor.spaceId},{projectId:r.projectId,operationId:row.operation_id},result?.receipt_id??row.receipt_id,{authorize:this.#authorize,readOnly:true});
    const usable=Boolean(result&&!context.reason),requiresAttention=!usable;
    if(r.view==='all'||requiresAttention)entries.push({commandId:row.command_id,operationId:row.operation_id,selectedReceiptId:row.receipt_id,recordedDecision:row.decision,
     hasApplication:Boolean(result),usable,currentBlock:context.reason,requiresAttention,requiresExplicitCommand:!result&&!context.reason,syntheticOnly:true,mayResubmit:false,budgetReleased:false});
   }
   return {entries,nextCursor:rows.length>r.limit?encodeRecoveryCursor(this.#key,{binding,upper,after:rows[r.limit-1].command_id,expires}):null};
 }
}
