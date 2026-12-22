import test from'node:test';import assert from'node:assert/strict';import{hash}from'../src/discovery/candidates.mjs';
import{bindOwnershipProfile,bindOwnershipCardWorks,assessOwnership,evaluateOwnershipCapture}from'../src/discovery/account-ownership.mjs';
const at='2026-12-04T05:30:00.000Z',creatorId='MS4testprofile00000001',url='https://www.douyin.com/user/'+creatorId;
const row=(name='张老师',bio='我是张老师，英国大学毕业',cert='')=>({creatorId,sourceUrl:url,status:'profile_bound',finalUrlMatches:true,headerText:name+'\n'+bio+'\n'+cert,headerNodes:[{text:bio}],response:{creatorId,name,bio,enterpriseVerifyReason:cert,customVerify:'',observedAt:at},profileResponseWorks:[],profileCards:[]});
const classify=(r,works=[])=>assessOwnership({profile:bindOwnershipProfile(r),works,asOf:at});
test('semantic header name preserves emoji identity already bound by the collector without accepting a foreign name',()=>{const r=row('🇬🇧英国学姐','英国留学4年老学姐');r.headerText='英国学姐\n英国留学4年老学姐';r.headerNodes.push({text:'🇬🇧英国学姐'});assert.equal(bindOwnershipProfile(r).name,'🇬🇧英国学姐');assert.equal(bindOwnershipProfile(r).bioBound,true);r.response.name='🇺🇸另一个学姐';assert.equal(bindOwnershipProfile(r),null);});
test('full biography and certification must bind the same profile and DOM',()=>{
 const r=row('张老师','完整简介😀','某教育公司');assert.equal(bindOwnershipProfile(r).bio,'完整简介😀');assert.equal(bindOwnershipProfile(r).certificate,'某教育公司');
 r.headerNodes=[{text:'完整简介...'}];assert.equal(bindOwnershipProfile(r).bioBound,false);r.headerText='另一个人';assert.equal(bindOwnershipProfile(r),null);
 const wrong=row();wrong.response.creatorId='foreign';assert.equal(bindOwnershipProfile(wrong),null);
 const empty=row('学姐','');assert.equal(bindOwnershipProfile(empty).bioBound,false);assert.equal(bindOwnershipProfile(empty).certificateAbsenceVerified,false);
});
test('personal positioning, public team and organization account are distinct; company certification alone is unresolved',()=>{
 assert.equal(classify(row()).state,'personal_ip');
 assert.equal(classify(row('聪哥说留学','启航留学CEO')).state,'personal_with_team');
 assert.equal(classify(row('edvoy留学','英国本土留学服务机构')).state,'institution_official');
 const mixed=classify(row('张老师','我是张老师，英国大学毕业','某教育公司'));assert.equal(mixed.state,'needs_review');assert.equal(mixed.excluded,false);assert.equal(mixed.authenticityVerified,false);
 assert.equal(classify(row('Anna 英国留学','英国本科｜硕士申请服务')).state,'needs_review');
 assert.equal(classify(row('露娜留学教育规划','留英18年英国本土认证机构','上海某教育公司')).state,'needs_review');
 assert.equal(classify(row('张老师','毕业拿文凭，本科申请服务')).state,'needs_review');
 assert.equal(classify(row('文哥讲留学','英国本科➕英国硕士｜留学行业经验')).state,'personal_ip');
});
test('team statements require complete, recent and same-author works; old observations are not fresh evidence',()=>{
 const w={creatorId,workId:'7700000000000000001',title:'我们这边导师全程服务',titleComplete:true,publishedAt:'2026-11-20T00:00:00.000Z',observedAt:at,sourceUrl:'https://www.douyin.com/video/7700000000000000001'};
 assert.equal(classify(row(),[w]).state,'personal_with_team');
 assert.equal(classify(row(),[{...w,title:'夏校课程让学生体验当CEO，学习团队管理'}]).state,'personal_ip');
 for(const change of [{creatorId:'other'},{titleComplete:false},{publishedAt:'2020-01-01T00:00:00Z'},{observedAt:'2026-11-01T00:00:00Z'}])assert.equal(classify(row(),[{...w,...change}]).state,'personal_ip');
 const r=row();r.response.observedAt='2026-12-05T00:00:00Z';assert.equal(classify(r).state,'needs_review');
});
test('profile card binding accepts only full exact description or observed author prefix',()=>{
 const r=row(),w={creatorId,name:'张老师',workId:'7700000000000000001',title:'我在英国学习😀',observedAt:at,publishedAt:at};r.profileResponseWorks=[w];r.profileCards=[{workId:w.workId,sourceUrl:'https://www.douyin.com/video/'+w.workId,candidates:['张老师：我在英国学习😀']}];
 assert.equal(bindOwnershipCardWorks(r).length,1);r.profileCards[0].candidates=['其他老师：我在英国学习😀','我在英国学习'];assert.equal(bindOwnershipCardWorks(r).length,0);
 r.profileCards[0].candidates=[w.title];r.profileCards[0].sourceUrl='https://other.example/video/'+w.workId;assert.equal(bindOwnershipCardWorks(r).length,0);r.profileCards[0].sourceUrl='https://www.douyin.com/video/'+w.workId;
 r.profileCards[0].candidates=[w.title];r.profileResponseWorks[0]={...w,creatorId:'other'};assert.equal(bindOwnershipCardWorks(r).length,0);
});
test('frozen targets, cross-project isolation and partial recovery are enforced',()=>{
 const source={version:'douyin-search-trial.1',scope:{projectId:'p1'},result:{authors:Array.from({length:22},(_,i)=>({creatorId:'c'+i,name:'n'+i,profileUrl:'https://www.douyin.com/user/c'+i,decision:{state:'account_type_review'},accountType:{state:'unknown'},triage:{state:'needs_evidence',works:[]}}))}};
 const capture={version:'account-ownership-capture.1',sourceRunDigest:hash(source),scope:{projectId:'p1',runId:'new'},targets:source.result.authors.map(a=>({creatorId:a.creatorId})),rows:[],updatedAt:at,state:'stopped',stopReason:'login_prompt'};
 const r=evaluateOwnershipCapture(source,capture);assert.equal(r.rows.length,22);assert.equal(r.attemptedCount,0);assert.equal(r.counts.needs_review,22);assert.equal(r.businessWrites,0);
 assert.throws(()=>evaluateOwnershipCapture(source,{...capture,state:'completed'}),/missing targets/);
 assert.throws(()=>evaluateOwnershipCapture(source,{...capture,scope:{projectId:'p2'}}),/snapshot mismatch/);
 assert.throws(()=>evaluateOwnershipCapture(source,{...capture,rows:[{creatorId:'foreign'}]}),/foreign/);
 assert.throws(()=>evaluateOwnershipCapture(source,{...capture,targets:capture.targets.slice(0,21)}),/target mismatch/);
});
