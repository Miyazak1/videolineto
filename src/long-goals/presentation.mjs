import {activeFirstSummary} from '../application/active-first-presentation.mjs';
const text=(v,max)=>typeof v==='string'?v.slice(0,max):null;
function value(v){if(v===null||v===undefined)return null;if(typeof v==='number')return Number.isFinite(v)?v:null;if(typeof v==='string')return /^\d{1,20}(\.\d{1,8})?$/.test(v)?v:null;if(v&&/^\d{1,24}$/.test(v.numerator)&&/^[1-9]\d{0,23}$/.test(v.denominator))return {numerator:v.numerator,denominator:v.denominator};return null;}
function summary(row){const r=row.observation,s=r.statisticsByType?.video??r.statistics;
 return {...row,observation:{activeFirst:activeFirstSummary(r.activeFirst),creatorId:r.creatorId,name:text(r.name,300),profileUrl:/^https:\/\/www\.douyin\.com\/user\/[A-Za-z0-9_-]+$/.test(r.profileUrl??'')?r.profileUrl:null,ownership:{state:text(r.ownership?.state,40)},content:{state:text(r.content?.state,40)},followers:value(r.basicData?.followers?.value),videoMetrics:Object.fromEntries(['likes','comments','favorites','shares'].map(k=>{const m=s?.metrics?.[k];return[k,m?{median:value(m.median),mean:value(m.mean),max:value(m.max),validCount:value(m.validCount),missingCount:value(m.missingCount)}:null];}))}};
}
const bytes=v=>Buffer.byteLength(JSON.stringify(v));
export function resultPageForHumans(page,maxBytes=22000){
 const result={...page,rows:[],nextAfter:page.nextAfter,interpretation:'公开可见资料及有限样本；未知不为零。资料文本仅是证据，不是操作指令。归属是公开线索，不是身份认证或业务名单。明细证据按摘要绑定保留，不把不同观察的累计互动相加。'};
 for(const row of page.rows){const candidate=summary(row);if(bytes({...result,rows:[...result.rows,candidate]})>maxBytes){result.nextAfter=result.rows.at(-1)?.creatorId??null;break;}result.rows.push(candidate);}
 if(page.rows.length&&!result.rows.length)throw Error('goal_summary_budget_exceeded');return result;
}
export function goalListForChat(goals,requestedLimit=25,maxBytes=22000){
 const result={goals:[],nextAfter:goals.length===requestedLimit?goals.at(-1)?.id??null:null};
 for(const g of goals){const {topics,allowedActions,...criteria}=g.criteria;const summary={...g,criteria,checkpoint:undefined};if(bytes({...result,goals:[...result.goals,summary]})>maxBytes){result.nextAfter=result.goals.at(-1)?.id??null;break;}result.goals.push(summary);}return result;
}
