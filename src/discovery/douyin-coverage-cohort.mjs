import {hash} from './candidates.mjs';
const boundDetail=(detail,id,creatorId=null)=>Boolean(detail?.access==='no_explicit_access_prompt'&&detail.routeMatches&&detail.workUiVisible&&
  detail.response?.workId===id&&/^MS4[A-Za-z0-9_-]{7,197}$/.test(detail.response.creatorId??'')&&(!creatorId||detail.response.creatorId===creatorId));

export function classifyDouyinCohortSample(row) {
  const base={sampleId:row.sampleId,cohort:row.cohort,group:row.group,seedWorkId:row.seedWorkId,creatorId:row.creatorId??null,name:row.observedName??null,
    state:'inconclusive',reasons:[],linkedPages:0,observedWorks:0,controlVerified:false};
  const fail=reason=>({...base,reasons:[reason]});
  if(row.status==='duplicate_author')return{...base,state:'duplicate_author',reasons:['duplicate_of_'+row.duplicateOf]};
  if(!boundDetail(row.seedBefore,row.seedWorkId,row.creatorId))return fail('seed_identity_or_access_unverified');
  if(!row.profile||row.profile.access!=='no_explicit_access_prompt')return fail('profile_access_unverified');
  if(!boundDetail(row.control,row.control?.workId,row.creatorId))return fail('profile_control_detail_unverified');
  base.controlVerified=true;
  const pages=new Map();
  for(const page of row.profile.pages){
    if(page.statusCode!==0||page.requestCursor===null||page.rawCount!==page.works.length||page.works.some(w=>w.creatorId!==row.creatorId))return fail('invalid_profile_page_scope');
    const signature=p=>hash({next:p.nextCursor,more:p.hasMore,works:p.works.map(w=>({id:w.workId,date:w.publishedAt,top:w.isTop}))});
    if(pages.has(page.requestCursor)&&signature(pages.get(page.requestCursor))!==signature(page))return fail('conflicting_same_cursor_pages');
    pages.set(page.requestCursor,page);
  }
  if(!pages.has('0'))return fail('first_profile_page_not_observed');
  const chain=[],visited=new Set();let cursor='0';
  while(pages.has(cursor)&&chain.length<30){
    if(visited.has(cursor))return fail('cursor_cycle');visited.add(cursor);const page=pages.get(cursor);chain.push(page);
    if(page.hasMore===false)break;if(page.hasMore!==true||page.nextCursor===null)return fail('continuation_unknown');cursor=page.nextCursor;
  }
  const works=chain.flatMap(p=>p.works),ids=new Set(works.map(w=>w.workId));base.linkedPages=chain.length;base.observedWorks=ids.size;
  if(!ids.has(row.control.workId)||!row.profile.domWorkIds.includes(row.control.workId))return fail('profile_control_not_bound_to_visible_card');
  if(row.issues?.length)return fail('capture_issue_requires_review');
  if(ids.has(row.seedWorkId))return{...base,state:'listed',reasons:['external_seed_observed_in_profile']};
  if(!boundDetail(row.seedAfter,row.seedWorkId,row.creatorId))return fail('seed_not_reverified_after_profile');
  const seedTime=Date.parse(row.seedBefore.response.publishedAt);
  if(!Number.isFinite(seedTime)||Date.parse(row.seedAfter.response.publishedAt)!==seedTime)return fail('seed_publication_changed_or_unknown');
  const normal=works.filter(w=>[0,false].includes(w.isTop));
  if(works.some(w=>![0,1,false,true].includes(w.isTop)))return fail('pinned_state_unknown');
  if(normal.some(w=>!Number.isFinite(Date.parse(w.publishedAt))))return fail('post_publication_unknown');
  const uniqueNormal=[...new Map(normal.map(w=>[w.workId,w])).values()];
  if(uniqueNormal.some((w,i)=>i>0&&Date.parse(w.publishedAt)>Date.parse(uniqueNormal[i-1].publishedAt)))return fail('post_order_not_chronological');
  const ended=chain.at(-1).hasMore===false,crossed=uniqueNormal.some(w=>Date.parse(w.publishedAt)<seedTime);
  if(!ended&&!crossed)return fail('seed_date_not_covered_before_limit');
  return{...base,state:'confirmed_absent_from_observed_profile',reasons:[ended?'public_list_end_observed':'continuous_prefix_crossed_seed_date',
    'seed_still_accessible_after_profile'],boundary:'observed_public_profile_only_not_internal_root_cause'};
}

export function summarizeDouyinCohort(capture) {
  if(capture.version!=='douyin-coverage-cohort.1'||!capture.finishedAt||!Array.isArray(capture.samples)||capture.samples.length>18)throw new TypeError('bounded finished cohort required');
  const seen=new Map();
  const results=capture.samples.map(row=>{
    const result=classifyDouyinCohortSample(row);
    if(!result.creatorId)return result;
    const key=`${result.cohort}:${result.creatorId}`;
    if(seen.has(key)&&result.state!=='duplicate_author')return{...result,state:'duplicate_author',reasons:['same_creator_as_'+seen.get(key)]};
    seen.set(key,result.sampleId);return result;
  });
  const tally=rows=>{
    const listed=rows.filter(r=>r.state==='listed').length,absent=rows.filter(r=>r.state==='confirmed_absent_from_observed_profile').length;
    const valid=listed+absent;
    return{attempted:rows.length,listed,confirmedAbsent:absent,comparable:valid,inconclusive:rows.filter(r=>r.state==='inconclusive').length,
      duplicateAuthors:rows.filter(r=>r.state==='duplicate_author').length,
      absenceFraction:valid?{numerator:absent,denominator:valid}:null,
      denominator:'independent_external_seed_per_unique_author_with_verified_access_coverage_and_control'};
  };
  return{version:'douyin-coverage-cohort-report.1',sourceKind:capture.sourceKind,captureDigest:hash(capture),asOf:capture.finishedAt,results,
    newSamples:tally(results.filter(r=>r.cohort==='new')),historicalRechecks:tally(results.filter(r=>r.cohort==='historical_recheck')),
    newByGroup:Object.fromEntries([...new Set(results.filter(r=>r.cohort==='new').map(r=>r.group))].map(g=>[g,tally(results.filter(r=>r.cohort==='new'&&r.group===g))])),
    primaryNotAttempted:capture.plan.samples.filter(s=>!capture.samples.some(r=>r.sampleId===s.sampleId)).map(s=>s.sampleId),
    controls:{attempted:capture.samples.filter(s=>s.control).length,verified:results.filter(r=>r.controlVerified).length,
      boundary:'profile_derived_not_pooled_with_external_seed_absence_rate'},
    caveats:['convenience_search_sample_not_random','historical_problem_cases_reported_separately','one_seed_does_not_estimate_all_works_per_account',
      'failures_not_counted_as_absence','observed_association_not_internal_cause','not_platform_prevalence'],paidCalls:0,businessWrites:0};
}
