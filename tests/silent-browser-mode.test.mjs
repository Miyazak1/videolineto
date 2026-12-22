import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {CreatorBrowserSession} from '../scripts/lib/creator-browser-session.mjs';
import {createSessionBrowserWorkflow} from '../scripts/lib/session-browser-workflow.mjs';
import {inspectDouyinAccess} from '../scripts/lib/read-douyin-access.mjs';

test('silent manual login refuses before opening or announcing an invisible login page',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'silent-manual-gate-'));let opened=0,ready=0;
 const workflow=createSessionBrowserWorkflow({root,headless:true,openSession:async()=>{opened++;throw Error('must not launch');}});
 await assert.rejects(()=>workflow.loginAdapter({signal:new AbortController().signal,onReady:()=>ready++}),/explicit_manual_takeover/);
 assert.equal(opened,0);assert.equal(ready,0);
});
test('invalid browser mode fails before reading dependencies or opening a profile',async()=>{
 await assert.rejects(()=>CreatorBrowserSession.open({headless:'false'}),/invalid_browser_headless_mode/);
 assert.throws(()=>createSessionBrowserWorkflow({root:os.tmpdir(),headless:'true'}),/invalid_browser_headless_mode/);
});
test('a blank verification interstitial is gated by its explicit Douyin title, not treated as slow loading',async()=>{
 const page={url:()=> 'https://www.douyin.com/search/test',title:async()=> '验证码中间页',locator:()=>({innerText:async()=>'',filter(){return this;},evaluateAll:async()=>[]})};
 const actual=await inspectDouyinAccess(page);assert.equal(actual.code,'security_verification_required');assert.equal(actual.method,'explicit_verification_page_title');assert.equal(actual.authenticationVerified,false);
 page.url=()=> 'https://example.com/';assert.equal((await inspectDouyinAccess(page)).code,'no_explicit_access_prompt');
 page.url=()=> 'https://www.douyin.com/video/123';page.title=async()=> '如何识别验证码中间页';assert.equal((await inspectDouyinAccess(page)).code,'no_explicit_access_prompt');
});
test('headless mode reaches the owned session factory without falling back to a visible browser',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'silent-mode-propagation-'));let received,opens=0;
 const workflow=createSessionBrowserWorkflow({root,headless:true,openSession:async input=>{received=input;opens++;throw Error('synthetic_launch_failure');}});
 const result=await workflow.adapter({id:'run_'+ 'a'.repeat(32),dir:root,need:{maxMinutes:1,maxAuthors:1,maxWorks:2,rule:{groups:[{terms:['留学']}]}},signal:new AbortController().signal,progress:async()=>{}});
 assert.equal(result.state,'failed');assert.equal(result.stopReason,'synthetic_launch_failure');
 assert.equal(received.headless,true);assert.equal(opens,1);
});
