import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {requireValue} from './contract.mjs';

// Starts only an operator-configured read-only worker after native goal consent.
// No model-controlled executable, paths, environment or arguments. Child remains
// independent when Chat/host closes; no scheduler or Windows service installed.
export class DurableWorkerSupervisor{
 constructor({store,database,profileDir,connector,config,spawnProcess=spawn}){
  for(const key of ['nodePath','workerScript','adapterModule','adapterConfig','logRoot'])requireValue(path.isAbsolute(config[key]??''),'explicit_worker_reference_required');
  for(const key of ['nodePath','workerScript','adapterModule','adapterConfig'])requireValue(fs.statSync(config[key]).isFile(),'worker_reference_unavailable');
  Object.assign(this,{store,database,profileDir,connector,config,spawnProcess});
 }
 async wake(){const nonce='worker_'+randomUUID().replaceAll('-',''),scope={profileDir:this.profileDir,connector:this.connector,nonce};if(!this.store.reserveWorker(scope))return {requested:false,reason:'worker_already_starting_or_online'};
  fs.mkdirSync(this.config.logRoot,{recursive:true});const log=fs.openSync(path.join(this.config.logRoot,nonce+'.log'),'ax'),env={};for(const key of ['SystemRoot','WINDIR','PATH','PATHEXT','COMSPEC','TEMP','TMP'])if(process.env[key]!==undefined)env[key]=process.env[key];env.MEDIA_MODEL_DISABLED='1';
  try{const child=this.spawnProcess(this.config.nodePath,[this.config.workerScript,'--database',this.database,'--profile-dir',this.profileDir,'--connector',this.connector,'--worker-id',nonce,'--launch-nonce',nonce,'--control-ref',path.join(this.config.logRoot,nonce+'.control.json'),'--adapter-module',this.config.adapterModule,'--adapter-config',this.config.adapterConfig],{env,windowsHide:true,detached:true,stdio:['ignore',log,log]});
   await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});child.unref();return {requested:true,reason:'worker_start_requested'};
  }catch{this.store.workerPresence({...scope,state:'failed'});return {requested:false,reason:'worker_start_failed'};}finally{fs.closeSync(log);}
 }
}
