// A different supplier is not a different measurement. Keep estimates, creator
// aggregates and individual-work totals distinct, irrespective of vendor name.
export function assessSourceCompatibility(request,source){
 const reasons=[];
 if(!source.metrics.includes(request.metric))reasons.push('metric_not_offered');
 if(source.granularity!==request.granularity)reasons.push('granularity_mismatch');
 if(source.measurement!==request.measurement)reasons.push('measurement_mismatch');
 if(source.scope==='ranked_works_only'&&!request.rankingMembershipVerified)reasons.push('ranking_scope_not_proven');
 if(source.scope==='authorized_author_works'&&!request.authorAuthorizationVerified)reasons.push('author_authorization_missing');
 if(source.accessRequired&&!request.availableAccess?.includes(source.accessRequired))reasons.push('source_specific_access_missing');
 if(source.verification!=='real_sample_verified')reasons.push('not_real_data_verified');
 return{sourceId:source.id,usable:reasons.length===0,reasons,mandatorySupplier:false};
}
export function evaluateSourceAlternatives(request,sources){
 const assessments=sources.map(s=>assessSourceCompatibility(request,s));return{metric:request.metric,granularity:request.granularity,usableSourceIds:assessments.filter(a=>a.usable).map(a=>a.sourceId),assessments,specificSupplierRequired:false};
}
