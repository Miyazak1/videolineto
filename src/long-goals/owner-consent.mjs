import {randomBytes,randomUUID} from 'node:crypto';
import {hash} from '../discovery/candidates.mjs';
import {exact,requireValue,sessionKey} from './contract.mjs';

// Capabilities remain in this process. JSON supplied by a tool or HTTP body
// cannot manufacture a request context or a business approval proof.
const contexts=new WeakSet(),proofs=new WeakSet();
export function ownerRequestContext({origin,mode}){
 const value=Object.freeze({requestId:randomUUID(),origin,mode});contexts.add(value);return value;
}
export function assertOwnerApproval(proof,{session,challengeId,digest,kind}){
 requireValue(proofs.has(proof)&&proof.session===sessionKey(session)&&proof.challengeId===challengeId&&proof.digest===digest&&proof.kind===kind,'owner_confirmation_required');
 return proof.audit;
}
export class OwnerConsent{
 constructor({store,onRunnable=async()=>{},clock=Date.now}){Object.assign(this,{store,onRunnable,clock});this.requests=new Map();}
 request(session,goal,kind,callId){
  for(const r of this.requests.values())if(r.session===sessionKey(session)&&r.goalId===goal.id&&r.kind===kind&&!r.consumed&&r.expires>this.clock())return {required:true,channel:'owner_sidebar',requestId:r.id};
  const c=this.store.challenge(session,goal.id,kind),r={...c,session:sessionKey(session),callId,consumed:false,preparation:null};this.requests.set(c.id,r);
  this.store.recordConsentAudit(session,c.id,'owner_consent_requested',{channel:'chat_request_only',callId});
  return {required:true,channel:'owner_sidebar',requestId:c.id};
 }
 resolve(session,id){const r=this.requests.get(id);requireValue(r&&r.session===sessionKey(session),'owner_confirmation_denied');return r;}
 audit(session,r,event,context,extra={}){this.store.recordConsentAudit(session,r.id,event,{channel:'authenticated_owner_sidebar',requestId:context.requestId,origin:context.origin,originMode:context.mode,...extra});}
 async execute(session,action,input,context){
  requireValue(contexts.has(context),'owner_confirmation_source_required');
  if(action==='list'){
   exact(input,[]);return {requests:[...this.requests.values()].filter(r=>{if(r.session!==sessionKey(session)||r.consumed||r.expires<=this.clock())return false;try{return this.store.assertPendingConsent(session,r.id);}catch{return false;}}).map(r=>({requestId:r.id,goalId:r.goalId,kind:r.kind,digest:r.digest,expiresAt:new Date(r.expires).toISOString(),goal:r.kind==='execute'?this.store.inspect(session,r.goalId):null}))};
  }
  exact(input,action==='prepare'?['requestId','clientId']:['requestId','clientId','token','confirmation','decision']);
  const r=this.resolve(session,input.requestId);
  try{
   requireValue(r.expires>this.clock(),'owner_confirmation_expired');
   requireValue(typeof input.clientId==='string'&&/^[a-f0-9-]{36}$/.test(input.clientId),'owner_confirmation_client_required');
   const client=hash(input.clientId);
   if(action==='prepare'){
    requireValue(!r.consumed,'owner_confirmation_consumed');
    this.store.assertPendingConsent(session,r.id);
    const token=randomBytes(32).toString('hex'),phrase='确认 '+randomBytes(4).toString('hex');
    r.preparation={token:hash(token),phrase,client,contextMode:context.mode,origin:context.origin};
    this.audit(session,r,'owner_consent_prepared',context,{clientIdHash:client});
    return {token,phrase,expiresAt:new Date(r.expires).toISOString()};
   }
   requireValue(action==='submit','owner_confirmation_denied');
   const p=r.preparation;
   requireValue(p&&p.client===client&&p.contextMode===context.mode&&p.origin===context.origin&&typeof input.token==='string'&&hash(input.token)===p.token,'owner_confirmation_binding_mismatch');
   requireValue(input.decision==='approve'&&input.confirmation===p.phrase,'owner_confirmation_text_required');
   if(r.consumed)return {goal:this.store.inspect(session,r.goalId),replayed:true};
   const audit={version:'owner-consent.1',channel:'authenticated_owner_sidebar',requestId:context.requestId,origin:context.origin,originMode:context.mode,clientIdHash:client,clientIdEvidence:'ui_instance_claim_bound_to_capability',authenticatedPrincipal:'owner',decision:'approve',at:new Date(this.clock()).toISOString(),callId:r.callId,questionAnswerIsAuthority:false,physicalHumanIdentityCertified:false};
   const proof=Object.freeze({session:r.session,challengeId:r.id,digest:r.digest,kind:r.kind,audit});proofs.add(proof);
   // SQLite confirm writes the decision audit and activation in one transaction.
   let goal;try{goal=this.store.confirm(session,r.id,'owner-ui:'+hash({challengeId:r.id,requestId:context.requestId,tokenHash:p.token}),proof);}finally{proofs.delete(proof);}
   r.consumed=true;
   let dispatchPending=false;if(r.kind==='execute')try{await this.onRunnable();}catch{dispatchPending=true;}
   return {goal,replayed:false,dispatchPending};
  }catch(e){this.audit(session,r,'owner_consent_rejected',context,{reason:e.code??'owner_confirmation_unavailable'});throw e;}
 }
}
