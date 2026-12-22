export const manualCheckLifetimeMs=120000;
export function validateManualCheck(receipt,{session,gateEpoch,accessGate,now=Date.now()}={}){
 const invalid=reason=>({valid:false,reason});
 if(!receipt)return invalid('no_manual_check');
 if(receipt.state!=='gate_not_observed'||receipt.authenticationVerified!==false)return invalid('check_not_ready');
 if(!session||session.closed||session.bad||session.activeLeaseId)return invalid('session_not_idle');
 if(receipt.sessionId!==session.id||receipt.targetId!==session.targetId||receipt.contextId!==session.contextId)return invalid('session_changed');
 if(accessGate||receipt.gateEpoch!==gateEpoch)return invalid('gate_changed');
 const checked=Date.parse(receipt.checkedAt),expires=Date.parse(receipt.expiresAt);
 if(!Number.isFinite(checked)||!Number.isFinite(expires)||checked>now||expires<=now||expires-checked>manualCheckLifetimeMs)return invalid('check_expired');
 return {valid:true,reason:'gate_not_observed_identity_unverified'};
}
