import {DurableGoalStore} from '../../src/long-goals/sqlite-store.mjs';
import {DurableGoalWorker} from '../../src/long-goals/worker.mjs';
import {createContinuousDiscoveryAdapter} from '../../src/long-goals/discovery-adapter.mjs';
const [file,mode]=process.argv.slice(2),store=new DurableGoalStore({file,sourceKind:'synthetic'});
const execute=createContinuousDiscoveryAdapter({store,discoverPage:async()=>{throw Error('should_use_saved_author_queue');},collectAuthor:async({author,bindChild})=>{
 if(!author.childRunId)bindChild('run_'+'f'.repeat(32));
 process.send?.({event:'author',pid:process.pid,creatorId:author.creatorId,operationKey:author.operationKey,childRunId:author.childRunId??'run_'+'f'.repeat(32),sourceDigest:author.source.digest});
 if(mode==='crash')await new Promise(()=>{});
 return {row:{creatorId:author.creatorId,ownership:{state:'personal_ip'},content:{state:'recommendable'},basicData:{followers:{value:5000}},statistics:{metrics:{likes:{median:100,validCount:20}}}}};
 }});
const worker=new DurableGoalWorker({store,profileDir:'process-profile',connector:'process-connector',workerId:'worker-'+process.pid,leaseMs:600,adapter:execute});
try{process.send?.({event:'result',value:await worker.tick()});}finally{store.close();process.disconnect?.();}
