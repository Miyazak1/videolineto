// A bounded discovery goal is a read-only candidate assessment, never shortlist approval.
export function validateSearchGoal(value){
 if(!value||Object.getPrototypeOf(value)!==Object.prototype||Object.keys(value).some(k=>!['desiredCount','minFollowers','minMedianLikes','minSamples','maxRounds'].includes(k)))throw Error('invalid search goal');
 const goal={desiredCount:value.desiredCount,minFollowers:value.minFollowers??0,minMedianLikes:value.minMedianLikes??0,minSamples:value.minSamples??5,maxRounds:value.maxRounds??3};
 for(const [key,min,max]of [['desiredCount',1,20],['minFollowers',0,1000000000],['minMedianLikes',0,1000000000],['minSamples',1,80],['maxRounds',1,3]])if(!Number.isSafeInteger(goal[key])||goal[key]<min||goal[key]>max)throw Error('invalid goal '+key);
 return goal;
}
const number=value=>{if(value===null||value===undefined)return null;if(typeof value==='number')return Number.isFinite(value)&&value>=0?value:null;if(typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value))return number(Number(value));if(typeof value==='object'&&/^\d+$/.test(value.numerator)&&/^[1-9]\d*$/.test(value.denominator))return number(Number(value.numerator)/Number(value.denominator));return null;};
const below=(value,threshold)=>typeof value==='object'&&value!==null&&/^\d+$/.test(value.numerator)&&/^[1-9]\d*$/.test(value.denominator)?BigInt(value.numerator)<BigInt(threshold)*BigInt(value.denominator):typeof value==='string'&&/^\d+$/.test(value)?BigInt(value)<BigInt(threshold):number(value)<threshold;
export function assessSearchGoal(row,goal,{legacyInstitutionState=false}={}){
 const followers=number(row.basicData?.followers?.value),stats=row.statisticsByType?.video??row.statistics,likes=number(stats?.metrics?.likes?.median),samples=stats?.metrics?.likes?.validCount??0;
 const reasons=[],missing=[];
 if((legacyInstitutionState?['institutional_official','institution','excluded']:['institution_official','institutional_official','institution','excluded']).includes(row.ownership?.state))reasons.push('institutional_account');
 else if(!['personal_ip','personal_with_team'].includes(row.ownership?.state))missing.push('ownership_unverified');
 if(row.content?.state==='excluded')reasons.push('content_not_matched');else if(row.content?.state!=='recommendable')missing.push('content_evidence_insufficient');
 if(followers===null)missing.push('followers_missing');else if(below(row.basicData.followers.value,goal.minFollowers))reasons.push('followers_below_threshold');
 if(likes===null)missing.push('likes_missing');else if(below(stats.metrics.likes.median,goal.minMedianLikes))reasons.push('likes_below_threshold');
 if(!Number.isSafeInteger(samples)||samples<goal.minSamples)missing.push('insufficient_likes_samples');
 return {state:reasons.length?'excluded':missing.length?'needs_review':'matched',reasons:[...reasons,...missing],followers,medianLikes:likes,validLikesSamples:samples,statisticsType:'video',shortlistConfirmed:false};
}
// Review projections retain the original historical assessment, but cannot
// exclude an account using a median whose required sample count was not met.
export function assessEvidenceCompleteSearchGoal(row,goal){
 const original=assessSearchGoal(row,goal),provisional=original.reasons.includes('likes_below_threshold')&&original.validLikesSamples<goal.minSamples;
 if(!provisional)return {...original,assessmentPolicy:'sample-sufficient-exclusion.1',provisionalReasons:[]};
 const reasons=original.reasons.filter(r=>r!=='likes_below_threshold'),hard=reasons.some(r=>['institutional_account','content_not_matched','followers_below_threshold'].includes(r));
 return {...original,state:hard?'excluded':'needs_review',reasons,assessmentPolicy:'sample-sufficient-exclusion.1',provisionalReasons:['likes_below_threshold_from_insufficient_samples']};
}
export function mergeGoalRows(reports,goal,options){
 const rows=new Map();for(const report of reports)for(const row of report.rows??[])if(!rows.has(row.creatorId))rows.set(row.creatorId,{...row,goalAssessment:assessSearchGoal(row,goal,options)});
 // Keep the first immutable observation; never add cumulative metrics across rounds.
 return [...rows.values()];
}
export function goalCounts(rows){return {scanned:rows.length,matched:rows.filter(r=>r.goalAssessment.state==='matched').length,needsReview:rows.filter(r=>r.goalAssessment.state==='needs_review').length,excluded:rows.filter(r=>r.goalAssessment.state==='excluded').length};}
