import test from 'node:test';import assert from 'node:assert/strict';import{searchTrialPage}from'../scripts/lib/search-trial-page.mjs';
test('trial page parses and untrusted snapshot content cannot close the script',()=>{
 for(const snapshot of [null,{active:false,run:{title:'</script><img onerror=alert(1)>'}}]){
  const html=searchTrialPage('fixed',snapshot),scripts=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];assert.equal(scripts.length,1);assert.doesNotThrow(()=>new Function(scripts[0][1]));
  assert.ok(!scripts[0][1].includes('</script>'));if(snapshot)assert.match(scripts[0][1],/\\u003c\/script>/);
 }
});
