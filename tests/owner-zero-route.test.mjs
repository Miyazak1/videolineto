import test from 'node:test';import assert from 'node:assert/strict';import {ownerZeroRoute} from '../scripts/lib/owner-zero-route.mjs';
const user=text=>({role:'user',source:{kind:'user'},content:[{type:'text',text}]});
test('synthetic adapter routes original user despite trailing host developer context',()=>{
 const tail={role:'developer',source:{kind:'system'},content:[{type:'text',text:'申请一个合成授权验收目标'}]};
 assert.deepEqual(ownerZeroRoute([user('只列出当前聊天目标，不申请任何目标'),tail]),{kind:'list'});
 assert.deepEqual(ownerZeroRoute([user('申请一个合成授权验收目标：'),tail]),{kind:'start'});
 assert.deepEqual(ownerZeroRoute([user('查询 target_12345678901234567890123456789012'),tail]),{kind:'state',goalId:'target_12345678901234567890123456789012'});
 assert.deepEqual(ownerZeroRoute([tail]),{kind:'reject'});
 assert.deepEqual(ownerZeroRoute([user('普通内容'),tail]),{kind:'reject'});
 assert.deepEqual(ownerZeroRoute([user('申请一个合成授权验收目标'),{role:'tool'}]),{kind:'reply'});
});
