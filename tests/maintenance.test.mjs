import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID} from 'node:crypto';
import {normalizeMaintenanceRequest} from '../src/maintenance/service.mjs';
const request=()=>({changeId:randomUUID(),operatorLabel:'维护人员标签',reason:'隔离演练',operation:'setProjectActions',target:{spaceId:'S',subject:'alice',projectId:randomUUID()},data:{actions:['project.read'],expectedRevision:1}});
test('maintenance rejects self-reported authority, unknown fields and broad cross-project scope',()=>{
 const r=request();assert.throws(()=>normalizeMaintenanceRequest({...r,approved:true}),{code:'invalid_input'});assert.throws(()=>normalizeMaintenanceRequest({...r,target:{...r.target,projectId:'*'}}),{code:'invalid_input'});assert.throws(()=>normalizeMaintenanceRequest({...r,data:{...r.data,actions:['project.create']}}),{code:'invalid_policy'});assert.throws(()=>normalizeMaintenanceRequest({...r,data:{...r.data,actions:['draft.read']}}),{code:'invalid_policy'});
});
test('maintenance input is detached, action order canonical and empty grants explicitly revoke',()=>{
 const r=request();r.data.actions=['draft.read','project.read'];const normalized=normalizeMaintenanceRequest(r);r.target.subject='another';r.data.actions.push('review.approve');assert.equal(normalized.target.subject,'alice');assert.deepEqual(normalized.data.actions,['draft.read','project.read']);assert.deepEqual(normalizeMaintenanceRequest({...request(),data:{actions:[],expectedRevision:1}}).data.actions,[]);
});
test('member creation metadata cannot contain a plaintext password or reset switch',()=>{
 const r={...request(),operation:'createMember',target:{spaceId:'S',subject:'alice'},data:{login:'alice',credentialVersion:randomUUID()}};assert.doesNotThrow(()=>normalizeMaintenanceRequest(r));assert.throws(()=>normalizeMaintenanceRequest({...r,data:{...r.data,password:'do-not-accept'}}),{code:'invalid_input'});
});
