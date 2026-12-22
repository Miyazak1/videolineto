import {AsyncTransactions} from '../async-transactions.mjs';
import {demand,digest} from '../domain.mjs';
const uuid=v=>demand(typeof v==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v),'invalid_input','UUID required');
export function normalizeApplication(verb,input){
 const keys=verb==='apply'?['projectId','operationId','receiptId','commandId']:verb==='inspect'?['projectId','operationId']:[];
 demand(keys.length&&input&&Object.getPrototypeOf(input)===Object.prototype&&Object.keys(input).length===keys.length&&keys.every(k=>Object.hasOwn(input,k)),'invalid_input','fixed application request required');
 demand(typeof input.projectId==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(input.projectId),'invalid_input','project required');
 const out={...input};for(const k of keys.filter(k=>k!=='projectId')){uuid(input[k]);out[k]=input[k].toLowerCase();}return out;
}
export class PostgresFactApplication{
 #tx;#worker;#authorize;
 constructor(pool,{authenticateWorker,authorize}={}){
  if(typeof authenticateWorker!=='function'||typeof authorize!=='function')throw new TypeError('trusted scoped worker and transaction policy required');
  this.#tx=new AsyncTransactions(pool);this.#worker=authenticateWorker;this.#authorize=authorize;
 }
 async #context(tx,w,r,receiptId){return evaluateFixedApplication(tx,w,r,receiptId,{authorize:this.#authorize});}
 async #run(handle,input,verb){
  const r=normalizeApplication(verb,input),w=await this.#worker(handle);
  demand(w?.kind==='system'&&typeof w.spaceId==='string'&&typeof w.workerId==='string'&&Array.isArray(w.projectIds)&&w.projectIds.includes(r.projectId),'access_denied','scoped backend worker required');
  return this.#tx.transaction(async tx=>{
   // Discover an existing immutable artifact only to locate its original receipt. Scope is never caller-supplied space.
   let artifact=(await tx.query('SELECT * FROM media_core.synthetic_applications WHERE space_id=$1 AND project_id=$2 AND operation_id=$3',[w.spaceId,r.projectId,r.operationId])).rows[0];
   if(verb==='inspect'&&!artifact)return {hasApplication:false,usable:false,syntheticOnly:true,mayResubmit:false,budgetReleased:false};
   const c=await this.#context(tx,w,r,verb==='apply'?r.receiptId:artifact.receipt_id);
   artifact=(await tx.query('SELECT * FROM media_core.synthetic_applications WHERE space_id=$1 AND project_id=$2 AND operation_id=$3',c.scope)).rows[0];
   let attempt;
   if(verb==='apply'){
    const hash=digest({workerId:w.workerId,...r});
    attempt=(await tx.query('SELECT * FROM media_core.fact_application_attempts WHERE space_id=$1 AND project_id=$2 AND command_id=$3',[w.spaceId,r.projectId,r.commandId])).rows[0];
    if(attempt)demand(attempt.input_digest===hash,'command_conflict','original application command differs');
    else{
     const decision=c.reason??(artifact&&artifact.receipt_id!==r.receiptId?'pending_fact':'applied');
     if(decision==='applied'&&!artifact)artifact=(await tx.query('INSERT INTO media_core.synthetic_applications VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[...c.scope,r.receiptId,c.original.task_id,c.original.source_object_id,c.original.source_revision,c.receipt.payload.value])).rows[0];
     attempt=(await tx.query('INSERT INTO media_core.fact_application_attempts VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[w.spaceId,r.projectId,r.commandId,r.operationId,r.receiptId,w.workerId,hash,decision])).rows[0];
    }
   }
   // A different selected fact can never validate the existing artifact.
   const usable=Boolean(artifact&&!c.reason&&artifact.receipt_id===c.receipt.receipt_id);
   return {hasApplication:Boolean(artifact),usable,syntheticOnly:true,observedBlock:c.reason??(artifact&&artifact.receipt_id!==c.receipt.receipt_id?'pending_fact':null),
    ...(attempt?{recordedDecision:attempt.decision,commandId:attempt.command_id}:{}),
    ...(usable?{result:{operationId:r.operationId,receiptId:artifact.receipt_id,sourceRevision:artifact.source_revision,value:artifact.value}}:{}),mayResubmit:false,budgetReleased:false};
  });
 }
 apply(handle,input){return this.#run(handle,input,'apply');}
 inspect(handle,input){return this.#run(handle,input,'inspect');}
}

export async function evaluateFixedApplication(tx,w,r,receiptId,{authorize,readOnly=false}) {
 const lock=readOnly?'SHARE':'UPDATE';
 const factLock=readOnly?'':' FOR UPDATE';

  const meta=await tx.query('SELECT version FROM media_core.fact_application_meta');demand(meta.rowCount===1&&meta.rows[0].version===1,'schema_incompatible','application schema required');
  const scope=[w.spaceId,r.projectId,r.operationId];
  const original=(await tx.query(`SELECT i.actor,t.task_id,t.source_object_id,t.source_revision FROM media_core.external_intents i
   JOIN media_core.business_tasks t USING(space_id,project_id,task_id) WHERE i.space_id=$1 AND i.project_id=$2 AND i.operation_id=$3`,scope)).rows[0];
  demand(original,'access_denied','original operation unavailable');
  let allowed=true;for(const action of ['task.execute','object.write','task.read','object.read','operation.read']){if(await authorize(tx,original.actor,{projectId:r.projectId,action})!==true)allowed=false;}
  await tx.query(`SELECT id FROM media_core.projects WHERE space_id=$1 AND id=$2 FOR ${lock}`,scope.slice(0,2));
  const source=(await tx.query('SELECT current_revision FROM media_core.objects WHERE space_id=$1 AND project_id=$2 AND id=$3 FOR SHARE',[w.spaceId,r.projectId,original.source_object_id])).rows[0];
  // Receipt -> dispatch matches receipt ingestion lock order. Never hold dispatch while waiting on receipt.
  const linked=(await tx.query('SELECT receipt_id FROM media_core.synthetic_receipt_links WHERE space_id=$1 AND project_id=$2 AND operation_id=$3 AND receipt_id=$4',[...scope,receiptId])).rows[0];
  demand(linked,'access_denied','receipt must belong to original operation');
  // Read lists use MVCC observations, not accumulated receipt/dispatch locks across operations.
  const receipt=(await tx.query(`SELECT * FROM media_core.synthetic_receipts WHERE space_id=$1 AND receipt_id=$2${factLock}`,[w.spaceId,receiptId])).rows[0];
  const dispatch=(await tx.query(`SELECT state FROM media_core.synthetic_dispatches WHERE space_id=$1 AND project_id=$2 AND operation_id=$3${factLock}`,scope)).rows[0];
  const variants=await tx.query('SELECT content_digest FROM media_core.synthetic_receipt_variants WHERE space_id=$1 AND receipt_id=$2 LIMIT 1',[w.spaceId,receiptId]);
  const reason=!allowed?'pending_permission':source?.current_revision!==original.source_revision?'pending_source':dispatch?.state!=='succeeded'||receipt.payload.status!=='succeeded'||typeof receipt.payload.value!=='string'||variants.rowCount?'pending_fact':null;
  return {scope,original,receipt,reason};
 
}
