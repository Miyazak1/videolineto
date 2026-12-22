import test from 'node:test';import assert from 'node:assert/strict';
import {assessSearchGoal,assessEvidenceCompleteSearchGoal} from '../src/discovery/search-goal.mjs';
const goal={minFollowers:1000,minMedianLikes:50,minSamples:5};
const row=(samples,median)=>({ownership:{state:'personal_ip'},content:{state:'recommendable'},basicData:{followers:{value:'1000'}},statisticsByType:{video:{metrics:{likes:{validCount:samples,median}}}}});
test('one low-like work cannot exclude an account when five valid works are required; historical replay stays unchanged',()=>{
 const r=row(1,10);assert.equal(assessSearchGoal(r,goal).state,'excluded');const reviewed=assessEvidenceCompleteSearchGoal(r,goal);assert.equal(reviewed.state,'needs_review');assert(reviewed.reasons.includes('insufficient_likes_samples'));assert.equal(reviewed.provisionalReasons.length,1);assert.equal(r.statisticsByType.video.metrics.likes.median,10);
});
test('sufficient low-like samples still exclude; review does not lower any numeric or ownership gate',()=>{
 assert.equal(assessEvidenceCompleteSearchGoal(row(5,49),goal).state,'excluded');assert.equal(assessEvidenceCompleteSearchGoal(row(5,50),goal).state,'matched');
 const follower=row(1,10);follower.basicData.followers.value='999';assert.equal(assessEvidenceCompleteSearchGoal(follower,goal).state,'excluded');
 const org=row(1,10);org.ownership.state='institution_official';assert.equal(assessEvidenceCompleteSearchGoal(org,goal).state,'excluded');
 const unknown=row(5,100);unknown.ownership.state='needs_review';assert.equal(assessEvidenceCompleteSearchGoal(unknown,goal).state,'needs_review');
});
