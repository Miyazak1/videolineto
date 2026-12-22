// A delayed list response may predate an already acknowledged owner decision.
// Preserve newer revisions only while the id remains in the authorized list.
export function mergeGoalViews(current,incoming){
 const prior=new Map(current.map(g=>[g.id,g]));
 return incoming.map(g=>{const old=prior.get(g.id);return old&&Number.isSafeInteger(old.revision)&&Number.isSafeInteger(g.revision)&&old.revision>g.revision?old:g;});
}
export function applyConfirmedGoal(current,goal){
 if(!goal||typeof goal.id!=='string'||!Number.isSafeInteger(goal.revision))return current;
 return mergeGoalViews(current,current.some(g=>g.id===goal.id)?current.map(g=>g.id===goal.id?goal:g):[...current,goal]);
}
