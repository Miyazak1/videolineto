import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {readDeepSeekEnv} from '../scripts/lib/deepseek-env.mjs';

test('.env supports comments and quoted credential without importing unrelated environment',async()=>{
 const file=path.join(await fs.mkdtemp(path.join(os.tmpdir(),'deepseek-env-')),'.env');
 await fs.writeFile(file,'# synthetic credential only\nDEEPSEEK_API_KEY="synthetic-test-value"\nUNRELATED_TEST_VALUE=not-imported\n');
 const before=process.env.UNRELATED_TEST_VALUE;
 assert.equal(await readDeepSeekEnv(file),'synthetic-test-value');
 assert.equal(process.env.UNRELATED_TEST_VALUE,before);
});
test('empty or malformed credentials fail without echoing the value',async()=>{
 const file=path.join(await fs.mkdtemp(path.join(os.tmpdir(),'deepseek-env-')),'.env');
 for(const source of ['DEEPSEEK_API_KEY=\n','OTHER=synthetic\n','DEEPSEEK_API_KEY="synthetic secret"\n']){
  await fs.writeFile(file,source);await assert.rejects(()=>readDeepSeekEnv(file),{message:'DEEPSEEK_API_KEY in model .env is empty or malformed'});
 }
});
