import test from 'node:test';
import assert from 'node:assert/strict';
import {zstdCompressSync} from 'node:zlib';
import {decodeNativeSession} from '../scripts/lib/read-native-session.mjs';
test('native audit reads tool results beyond the first concatenated Zstd frame',()=>{
 const records=[{type:'session',id:'synthetic'},{type:'tool/call',seq:1},{type:'tool/result',seq:2},{type:'turn/end',seq:3}],frames=records.map(r=>zstdCompressSync(Buffer.from(JSON.stringify(r)+'\n')));assert.deepEqual(decodeNativeSession(Buffer.concat(frames)),records);
});
test('native audit rejects truncated data rather than treating a header as completed work',()=>{
 const a=zstdCompressSync(Buffer.from('{"type":"session"}\n')),b=zstdCompressSync(Buffer.from('{"type":"turn/end"}\n'));assert.throws(()=>decodeNativeSession(Buffer.concat([a,b.subarray(0,b.length-2)])));
});
