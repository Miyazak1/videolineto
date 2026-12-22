// Deliberately narrow scripted adapter for synthetic wiring acceptance only.
export function ownerZeroRoute(messages){
 const last=messages.at(-1);
 if(last?.role==='tool')return{kind:'reply'};
 const user=messages.findLast(m=>m.role==='user'&&m.source?.kind==='user');
 const text=user?.content?.filter(b=>b.type==='text').map(b=>b.text).join('')??'';
 const foreign=text.match(/target_[a-f0-9]{32}/)?.[0];
 if(foreign)return{kind:'state',goalId:foreign};
 if(/只列出|当前聊天目标/.test(text))return{kind:'list'};
 if(/申请一个合成授权验收目标|重新准备同一个合成目标确认/.test(text))return{kind:'start'};
 return{kind:'reject'};
}
