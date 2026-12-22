import test from'node:test';import assert from'node:assert/strict';import{unifiedCandidatesPage}from'../scripts/lib/unified-candidates-page.mjs';
test('unified page script parses and structural metadata is not interpolated into executable code',()=>{
 const p={candidateCount:0,ownershipCovered:0,counts:{},asOf:'2026-12-04T00:00:00Z',need:{keywords:['</script><img src=x onerror=alert(1)>']},rows:[]};
 const html=unifiedCandidatesPage(p),scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];assert.equal(scripts.length,1);assert.doesNotThrow(()=>new Function(scripts[0][1]));assert.ok(!html.includes('<img src=x'));assert.ok(html.includes('&lt;img src=x'));assert.match(html,/统计|互动/);
});
