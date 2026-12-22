import test from 'node:test';
import assert from 'node:assert/strict';
import {selectCompleteDouyinDescription} from '../src/discovery/douyin-description.mjs';
test('full split description with restored emoji binds despite layout whitespace',()=>{
  const expected='同样是录取通知✨。\n✅美国：热情';
  assert.equal(selectCompleteDouyinDescription([{text:'同样是录取通知✨。✅美国：热情'}],expected).text,'同样是录取通知✨。✅美国：热情');
  assert.equal(selectCompleteDouyinDescription([{text:'同样是录取通知。美国：热情'}],expected),null);
});
test('truncated, contradictory and unrelated title candidates never bind',()=>{
  const expected='本科申请不保证录取';
  for(const text of ['本科申请…','本科申请保证录取','其他本科申请不保证录取']) assert.equal(selectCompleteDouyinDescription([{text}],expected),null);
});
test('collapse label may only be removed when actually observed; source ending in that word stays intact',()=>{
  assert.equal(selectCompleteDouyinDescription([{text:'完整正文收起'}],'完整正文'),null);
  assert.equal(selectCompleteDouyinDescription([{text:'完整正文收起'}],'完整正文',{collapseControlVisible:true}).text,'完整正文');
  assert.equal(selectCompleteDouyinDescription([{text:'请将材料收起'}],'请将材料收起',{collapseControlVisible:true}).text,'请将材料收起');
});
