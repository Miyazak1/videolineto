const id=v=>typeof v==='string'&&/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
export const hintStorageKey=member=>`mediaops.operation-hints:${JSON.stringify([member.spaceId,member.subject])}`;
export function operationHints(rows){
 if(!Array.isArray(rows))return [];const seen=new Set(),result=[];
 for(const row of rows){if(!row||!id(row.operationId)||seen.has(row.operationId)||typeof row.command!=='string'||!/^[A-Za-z]{1,60}$/.test(row.command)||row.projectId!==null&&!id(row.projectId)||!['pending','unconfirmed','committed'].includes(row.status))continue;seen.add(row.operationId);result.push({operationId:row.operationId,command:row.command,projectId:row.projectId,status:row.status});if(result.length===20)break;}
 return result;
}
export function loadOperationHints(storage,member){try{return operationHints(JSON.parse(storage.getItem(hintStorageKey(member))));}catch{return [];}}
export function saveOperationHints(storage,member,rows){const clean=operationHints(rows);try{storage.setItem(hintStorageKey(member),JSON.stringify(clean));}catch{}return clean;}
