export async function settleBrowserResponseReads(pending,{guard=()=>{},maxRounds=3}={}){
 let rounds=0;while(pending.size&&rounds<maxRounds){guard();await Promise.allSettled([...pending]);rounds++;}guard();return{rounds,remaining:pending.size};
}
