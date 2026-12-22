import argparse,json,socket,sys
from pathlib import Path
p=argparse.ArgumentParser();p.add_argument('--packages',required=True);p.add_argument('--image',required=True);p.add_argument('--output',required=True);a=p.parse_args()
sys.path.insert(0,a.packages)
def offline(*args,**kwargs): raise RuntimeError('network disabled in local metric OCR')
socket.socket.connect=offline;socket.create_connection=offline
from rapidocr import RapidOCR
from PIL import Image
import numpy as np
engine=RapidOCR(params={'Global.log_level':'error','Global.use_det':False,'Global.use_cls':False,'EngineConfig.onnxruntime.intra_op_num_threads':2,'EngineConfig.onnxruntime.inter_op_num_threads':1})
base=Image.open(a.image).convert('RGB');reads=[]
for scale in [2,3]:
 image=base.resize((base.width*scale,base.height*scale),Image.Resampling.BICUBIC)
 r=engine(np.array(image),use_det=False,use_cls=False)
 reads.append({'scale':scale,'text':' '.join(r.txts or []),'scores':[float(x) for x in (r.scores or [])]})
result={'engine':'RapidOCR','version':'3.10.0','localOnly':True,'networkDisabled':True,'originalUnchanged':True,'preprocessing':'two_bicubic_scales_no_text_added','reads':reads,'confidenceAvailable':True}
Path(a.output).write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
