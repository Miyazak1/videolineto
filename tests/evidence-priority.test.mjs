import {test} from 'node:test';import assert from 'node:assert/strict';import {prioritizeEvidence} from '../src/discovery/evidence-priority.mjs';
const candidate=(state,codes=[])=>({key:'bilibili:1',state,gaps:codes.map(code=>({code})),actions:[],basisDigest:'a'.repeat(64)});
test('conflicts and uncertain relevance require verification even when sample and fields are missing',()=>{
 const review=prioritizeEvidence(candidate('needs_review',['titles_incomplete_or_unknown']));assert.equal(review.code,'review_blocker');assert.ok(review.now[0].includes('核查'));for(const state of ['potentially_relevant','unclassified'])assert.equal(prioritizeEvidence(candidate(state,['recent_complete_sample_below_minimum'])).code,'verify_relevance');
});
test('existing fields precede stale-observation refresh, then recent sample expansion',()=>{
 assert.equal(prioritizeEvidence(candidate('needs_evidence',['titles_incomplete_or_unknown','observations_stale'])).code,'complete_fields');assert.equal(prioritizeEvidence(candidate('needs_evidence',['observations_stale'])).code,'refresh_evidence');assert.equal(prioritizeEvidence(candidate('needs_evidence',['recent_complete_sample_below_minimum'])).code,'expand_sample');
});
test('recommendable requires separate human review and every priority remains nonexecuting with unknown cost',()=>{
 const ready=prioritizeEvidence(candidate('recommendable'));assert.equal(ready.code,'manual_review');for(const state of ['needs_review','needs_evidence','potentially_relevant','unclassified','recommendable']){const p=prioritizeEvidence(candidate(state));assert.equal(p.executionAllowed,false);assert.equal(p.automaticPromotion,false);assert.equal(p.costEstimate,null);}
});
test('priority binds changed source basis and rejects unbound or unknown state',()=>{
 const c=candidate('needs_evidence');assert.notEqual(prioritizeEvidence(c).basisDigest,prioritizeEvidence({...c,basisDigest:'b'.repeat(64)}).basisDigest);assert.throws(()=>prioritizeEvidence({...c,basisDigest:'wrong'}));assert.throws(()=>prioritizeEvidence(candidate('approved')));
});
