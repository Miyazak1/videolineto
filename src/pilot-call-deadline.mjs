export function withBusinessDeadline(promise,milliseconds=15000){
 let timer;const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{const error=new Error('业务响应等待超时；结果未确认，请核查原操作编号，不重复提交');error.code='outcome_unknown';reject(error);},milliseconds);});
 return Promise.race([promise,deadline]).finally(()=>clearTimeout(timer));
}
