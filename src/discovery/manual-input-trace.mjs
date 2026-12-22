// Diagnostic metadata only: no coordinates, text, image data or challenge IDs.
const bounded=['queuedMs','displayedFrameAgeMs','frameTransportMs','frameDecodeMs','uiGestureHoldMs'];
export function validateManualInputTrace(trace){
 if(trace===undefined)return;
 if(!trace||Object.getPrototypeOf(trace)!==Object.prototype||Object.keys(trace).some(k=>!['sequence','frameSequence','pointerCancelled',...bounded].includes(k))||!Number.isSafeInteger(trace.sequence)||trace.sequence<1||trace.sequence>10000000||!Number.isFinite(trace.queuedMs)||trace.queuedMs<0||trace.queuedMs>300000)throw Error('invalid_manual_trace');
 for(const key of bounded)if(trace[key]!==undefined&&(!Number.isFinite(trace[key])||trace[key]<0||trace[key]>300000))throw Error('invalid_manual_trace');
 if(trace.frameSequence!==undefined&&(!Number.isSafeInteger(trace.frameSequence)||trace.frameSequence<1||trace.frameSequence>10000000)||trace.pointerCancelled!==undefined&&typeof trace.pointerCancelled!=='boolean')throw Error('invalid_manual_trace');
 return trace;
}
export function manualFrameTrace(frame,at){
 if(!frame)return {};
 const cap=n=>Math.min(300000,Math.max(0,n));
 return {frameSequence:frame.sequence,displayedFrameAgeMs:cap(at-frame.requestedAt),frameTransportMs:cap(frame.receivedAt-frame.requestedAt),frameDecodeMs:cap(frame.shownAt-frame.receivedAt)};
}
