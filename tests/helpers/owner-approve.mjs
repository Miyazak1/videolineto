import assert from 'node:assert/strict';
import {ownerRequestContext} from '../../src/long-goals/owner-consent.mjs';
export async function approveSynthetic(service,session,goal){
 assert.equal(goal.criteria.sourceKind,'synthetic','test helper must never approve platform goals');
 const clientId='12345678-1234-1234-1234-123456789abc',requestId=goal.ownerConfirmation.requestId,context=()=>ownerRequestContext({origin:'http://fixture.invalid',mode:'synthetic_test_controller'});
 const p=await service.ownerConsent.execute(session,'prepare',{requestId,clientId},context());
 return (await service.ownerConsent.execute(session,'submit',{requestId,clientId,token:p.token,confirmation:p.phrase,decision:'approve'},context())).goal;
}
