import {DurableGoalStore} from '../../src/long-goals/sqlite-store.mjs';
import {DurableGoalWorker} from '../../src/long-goals/worker.mjs';
const [file,mode]=process.argv.slice(2),store=new DurableGoalStore({file,sourceKind:'synthetic'});
const worker=new DurableGoalWorker({store,profileDir:'probe-profile',connector:'probe-connector',workerId:'probe-'+process.pid,leaseMs:600,
 adapter:async({lease})=>{
  process.send?.({event:'claimed',pid:process.pid,goalId:lease.goalId,stepId:lease.stepId,generation:lease.generation,cursor:lease.cursor,checkpoint:lease.checkpoint});
  if(mode==='crash')await new Promise(()=>{});
  return {observations:[{creatorId:'creator-after-restart',ownership:{state:'personal_ip'},content:{state:'recommendable'},basicData:{followers:{value:5000}},statistics:{metrics:{likes:{median:100,validCount:20}}}}],sourceKind:'synthetic',disposition:'continue',reason:'synthetic_page',checkpoint:{page:2},nextCursor:{page:3}};
 }});
try{const result=await worker.tick();process.send?.({event:'finished',result});}finally{store.close();process.disconnect?.();}
