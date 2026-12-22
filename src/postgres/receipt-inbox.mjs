import { AsyncTransactions } from '../async-transactions.mjs';
import { demand,digest } from '../domain.mjs';
import { encodeRecoveryCursor,decodeRecoveryCursor } from './recovery-cursor.mjs';
const id=v=>demand(typeof v==='string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v),'invalid_input','bounded namespace required');
const uuid=v=>demand(typeof v==='string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),'invalid_input','UUID required');
export function normalizeInboxRequest(verb,input){
 const keys=verb==='list'?['providerRef','accountRef','limit','cursor']:verb==='review'?['providerRef','accountRef','receiptId','commandId','decision','reason']:[];
 demand(keys.length && input && Object.getPrototypeOf(input)===Object.prototype && Object.keys(input).length===keys.length && keys.every(k=>Object.hasOwn(input,k)),'invalid_input','fixed inbox request required');
 id(input.providerRef);id(input.accountRef);
 if(verb==='list'){
  demand(Number.isInteger(input.limit)&&input.limit>=1&&input.limit<=50 && (input.cursor===null || typeof input.cursor==='string'&&input.cursor.length>0&&input.cursor.length<=4096),'invalid_input','bounded page required');
 }else{
  uuid(input.receiptId);uuid(input.commandId);
  demand(['hold','escalate'].includes(input.decision)&&typeof input.reason==='string'&&input.reason.trim().length>0&&input.reason.length<=1000,'invalid_input','non-resolving decision and reason required');
 }
 return {...input,...(verb==='review'?{receiptId:input.receiptId.toLowerCase(),commandId:input.commandId.toLowerCase()}:{} )};
}
export class PostgresReceiptInbox{
 #tx;#authenticate;#key;
 constructor(pool,{authenticate,cursorKey}={}){
  if(typeof authenticate!=='function')throw new TypeError('trusted human authentication required');
  this.#tx=new AsyncTransactions(pool);this.#authenticate=authenticate;this.#key=Buffer.isBuffer(cursorKey)?Buffer.from(cursorKey):null;
 }
 async #actor(handle){const actor=await this.#authenticate(handle);demand(actor?.kind==='human'&&actor.delegationId==null,'unsupported_identity','human account reviewer required');id(actor.spaceId);id(actor.subject);return {spaceId:actor.spaceId,subject:actor.subject,kind:'human',delegationId:null};}
 async #access(tx,actor,r,review=false){
  const meta=await tx.query('SELECT version FROM media_core.receipt_inbox_meta');demand(meta.rowCount===1&&meta.rows[0].version===1,'schema_incompatible','inbox schema required');
  const scope=[actor.spaceId,r.providerRef,r.accountRef];
  const guard=await tx.query('SELECT lock_token FROM media_core.receipt_inbox_guards WHERE space_id=$1 AND provider_ref=$2 AND account_ref=$3 FOR SHARE',scope);
  const grant=(await tx.query('SELECT actions FROM media_core.receipt_inbox_grants WHERE space_id=$1 AND provider_ref=$2 AND account_ref=$3 AND subject=$4',[...scope,actor.subject])).rows[0];
  demand(guard.rowCount===1&&grant?.actions.includes('receipt.read')&&(!review||grant.actions.includes('receipt.review')),'access_denied','current account inbox permission required');return scope;
 }
 async listQuarantined(handle,input){
  const r=normalizeInboxRequest('list',input),actor=await this.#actor(handle);
  return this.#tx.transaction(async tx=>{
   const scope=await this.#access(tx,actor,r), now=Number((await tx.query('SELECT extract(epoch FROM clock_timestamp()) AS now')).rows[0].now);
   const binding={space:actor.spaceId,subject:actor.subject,provider:r.providerRef,account:r.accountRef,view:'unlinked-receipts'};
   let upper,after='00000000-0000-0000-0000-000000000000',expires=now+300;
   if(r.cursor){const c=decodeRecoveryCursor(this.#key,r.cursor);demand(c&&digest(c.binding)===digest(binding)&&typeof c.expires==='number'&&c.expires>now,'invalid_cursor','expired or wrong inbox cursor');uuid(c.upper);uuid(c.after);upper=c.upper;after=c.after;expires=c.expires;}
   else upper=(await tx.query('SELECT receipt_id FROM media_core.synthetic_receipts WHERE space_id=$1 AND provider_ref=$2 AND account_ref=$3 ORDER BY receipt_id DESC LIMIT 1',scope)).rows[0]?.receipt_id;
   // Fail closed without a backend key, even for an empty first page.
   demand(Buffer.isBuffer(this.#key)&&this.#key.length===32,'cursor_key_unavailable','backend inbox cursor key required');
   if(!upper)return {entries:[],nextCursor:null};
   const rows=(await tx.query(`SELECT r.receipt_id,r.payload->>'status' AS status FROM media_core.synthetic_receipts r
    WHERE r.space_id=$1 AND r.provider_ref=$2 AND r.account_ref=$3 AND r.receipt_id>$4 AND r.receipt_id<=$5
    AND NOT EXISTS(SELECT 1 FROM media_core.synthetic_receipt_links l WHERE (l.space_id,l.receipt_id)=(r.space_id,r.receipt_id))
    ORDER BY r.receipt_id LIMIT $6`,[...scope,after,upper,r.limit+1])).rows;
   const more=rows.length>r.limit,entries=rows.slice(0,r.limit).map(row=>({receiptId:row.receipt_id,status:row.status,mapping:'quarantined',businessApplied:false}));
   return {entries,nextCursor:more?encodeRecoveryCursor(this.#key,{binding,upper,after:entries.at(-1).receiptId,expires}):null};
  });
 }
 async recordReview(handle,input){
  const r=normalizeInboxRequest('review',input),actor=await this.#actor(handle),hash=digest({actor,...r});
  return this.#tx.transaction(async tx=>{
   const scope=await this.#access(tx,actor,r,true);
   const receipt=(await tx.query('SELECT receipt_id FROM media_core.synthetic_receipts WHERE space_id=$1 AND provider_ref=$2 AND account_ref=$3 AND receipt_id=$4 FOR UPDATE',[...scope,r.receiptId])).rows[0];
   demand(receipt,'access_denied','receipt unavailable');
   const linked=(await tx.query('SELECT receipt_id FROM media_core.synthetic_receipt_links WHERE space_id=$1 AND receipt_id=$2',[actor.spaceId,r.receiptId])).rowCount>0;
   const values=[...scope,r.commandId,r.receiptId,JSON.stringify(actor),hash,r.decision,r.reason];
   const prior=(await tx.query('SELECT * FROM media_core.receipt_inbox_reviews WHERE space_id=$1 AND provider_ref=$2 AND account_ref=$3 AND command_id=$4',[...scope,r.commandId])).rows[0];
   let row=prior;
   if(!prior){
    demand(!linked,'already_linked','use original project workflow for linked receipt');
    row=(await tx.query('INSERT INTO media_core.receipt_inbox_reviews VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9) ON CONFLICT DO NOTHING RETURNING *',values)).rows[0];
    if(!row)row=(await tx.query('SELECT * FROM media_core.receipt_inbox_reviews WHERE space_id=$1 AND provider_ref=$2 AND account_ref=$3 AND command_id=$4',[...scope,r.commandId])).rows[0];
   }
   demand(row.input_digest===hash,'command_conflict','original inbox command has different input or actor');
   return {commandId:row.command_id,receiptId:row.receipt_id,decision:row.decision,reason:row.reason,currentlyQuarantined:!linked,businessApplied:false,providerQueryAllowed:false,mayResubmit:false,budgetReleased:false};
  });
 }
}
