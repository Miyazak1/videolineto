import test from 'node:test';import assert from 'node:assert/strict';
import{assessAccountType,personalIpDecision}from'../src/discovery/account-type.mjs';
const assess=(name,bio,extra={})=>{const c={creatorId:'MS4exampleperson',profile:{name,bio},unresolvedProfileConflict:false};return assessAccountType(c,[{creatorId:c.creatorId,name,bio,visibleText:name+'\n'+bio,sourceUrl:'https://www.douyin.com/search/test',observedAt:'2026-12-04T00:00:00Z',...extra}]);};
test('known institutional brand is excluded even if content is relevant',()=>{
 const a=assess('武汉新东方留学','专注留学规划与本科申请');assert.equal(a.state,'institution_official');assert.equal(personalIpDecision({state:'recommendable'},a).recommendable,false);assert.ok(a.evidence.length);
});
test('teachers and former employees are not automatically institution official',()=>{
 assert.equal(assess('前新东方张老师','我是张老师，毕业于英国大学').state,'personal_ip_candidate');
 assert.equal(assess('新东方张老师','留学咨询').excluded,false);
 assert.equal(assess('新东方离职日记','我在英国留学，大学毕业').excluded,false);
 assert.equal(assess('小王老师','我是小王，英国本科毕业').state,'personal_ip_candidate');
 assert.equal(assess('小王老师','我是小王，英国本科毕业，公司创始人').state,'personal_affiliated_review');
});
test('official institution, negation, affiliation and certification have separate boundaries',()=>{
 assert.equal(assess('某某大学','大学官方账号').excluded,true);
 assert.equal(assess('张老师官方账号','我是张老师，英国大学毕业').excluded,false);
 assert.equal(assess('留学资讯','不是机构官方号').state,'unknown');
 assert.equal(assess('张老师','英国大学毕业',{certification:'某某教育咨询有限公司',visibleText:'张老师 英国大学毕业 某某教育咨询有限公司'}).state,'personal_affiliated_review');
 assert.equal(assess('张老师','英国大学毕业',{visibleText:'张老师\n认证徽章\n某某教育咨询有限公司\n关注\n英国大学毕业'}).state,'personal_affiliated_review');
});
test('unbound receipt cannot certify a personal account or permit a recommendation',()=>{
 const a=assess('小王老师','我是小王，英国本科毕业',{creatorId:'someone_else'});assert.equal(a.state,'unknown');assert.equal(a.realPersonIdentityVerified,false);assert.equal(personalIpDecision({state:'recommendable'},a).recommendable,false);
});
test('degree service catalog is not a personal educational background; CEO affiliation is reviewed',()=>{
 assert.equal(assess('Anna 英国留学','英国私校｜本科｜硕士申请 & 升学规划，UCAS规划').state,'unknown');
 assert.equal(assess('聪哥说留学','启航国际留学CEO，本科硕士博士稳定录取').state,'personal_affiliated_review');
 assert.equal(assess('文哥讲留学','英国本科➕英国硕士｜申请服务').eligible,false);
});
test('only complete, owner-bound works may raise a team-affiliation review',()=>{
 const name='小王老师',bio='我是小王，英国大学毕业',creatorId='MS4exampleperson',title='本科留学，我们这边导师全程服务',workId='7700000000000000001';
 const c={creatorId,profile:{name,bio},evidence:[{observedAt:'2026-12-04T00:00:00Z',workAttribution:'consistent',work:{id:workId,title,url:'https://www.douyin.com/video/'+workId}}]},receipts=[{creatorId,name,bio,visibleText:name+' '+bio,sourceUrl:'https://www.douyin.com/search/test',observedAt:'2026-12-04T00:00:00Z'}];
 const w={workId,title,complete:true};let a=assessAccountType(c,receipts,[w]);assert.equal(a.state,'personal_affiliated_review');assert.equal(a.excluded,false);assert.ok(a.evidence.some(e=>e.sourceUrl.endsWith(workId)));
 assert.equal(assessAccountType(c,receipts,[{...w,complete:false}]).state,'personal_ip_candidate');
 assert.equal(assessAccountType(c,receipts,[{...w,workId:'foreign'}]).state,'personal_ip_candidate');
});
