// Status flags and preview metadata are not view counters.
export function isPlaybackCounterField(field){
 const leaf=String(field??'').split('.').at(-1);
 return /^(?:(?:video_)?(?:play|playback|view|vv)_(?:count|times|num)|(?:play|playback|view|vv)(?:Count|Times|Num))$/.test(leaf);
}
export function assessPlaybackFieldAudit(row){
 const observed=(row.playFieldValues??[]).filter(f=>typeof f.value==='string'&&/^(0|[1-9][0-9]*)$/.test(f.value));
 const counters=observed.filter(f=>isPlaybackCounterField(f.field)),positive=counters.filter(f=>BigInt(f.value)>0n),ignored=observed.filter(f=>!isPlaybackCounterField(f.field));
 const identityBound=row.responses?.length>0&&row.responses.every(r=>r.workId===row.workId&&r.creatorId===row.creatorId);
 return{workId:row.workId,creatorId:row.creatorId,name:row.name,identityBound,readiness:row.readiness?.state??'unknown',responseCount:row.responses?.length??0,counterObservations:counters,positiveCounterCandidates:positive,nonCounterFields:ignored,pagePlayText:row.pagePlayText??[],
  finding:row.readiness?.state!=='ready'||!identityBound?'not_ready_or_unbound_no_field_conclusion':positive.length?'positive_counter_requires_semantic_verification':counters.length?'only_zero_play_counters_observed_not_accepted':'no_recognized_play_counter_observed',
  verifiedPlayValue:null,availableMetric:false};
}
