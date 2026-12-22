const precise=new Set(['time_limit','manual_wait_time_limit','manual_takeover_expired','manual_takeover_cancelled','manual_takeover_aborted','manual_takeover_host_closed']);
export function captureStopReason({signal,sessionFailure=null,timeoutReason=null,error,lateGate=null}){
 if(signal?.aborted){const r=signal.reason;return r==='step_timeout'?'step_timeout_requires_review':precise.has(r)?r:'cancelled';}
 if(sessionFailure)return sessionFailure;
 if(timeoutReason)return timeoutReason;
 const code=error?.code??error?.message;
 if(precise.has(code))return code;
 return lateGate??String(error?.message??'capture_failed').slice(0,160);
}
