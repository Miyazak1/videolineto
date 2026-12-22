import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeDecisionPage,PostgresApplicationDecisions} from '../src/postgres/application-decisions.mjs';
test('decision pages reject unbounded limits and self-reported scope or current status',()=>{const r={projectId:'P',view:'attention',limit:2,cursor:null};for(const x of [{spaceId:'S'},{usable:true},{view:'latest'},{limit:51},{cursor:{}}])assert.throws(()=>normalizeDecisionPage({...r,...x}),{code:'invalid_input'});});
test('decision list is human-only and requires trusted policy adapters',async()=>{assert.throws(()=>new PostgresApplicationDecisions({}),TypeError);const s=new PostgresApplicationDecisions({connect(){throw new Error('must not connect');}},{authenticate:()=>({kind:'agent'}),authorize:()=>true});await assert.rejects(s.list({},{projectId:'P',view:'all',limit:2,cursor:null}),{code:'unsupported_identity'});});
