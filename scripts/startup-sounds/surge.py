"""Plays a Surge XT patch from code. python surge.py out.wav "Pads/Still" length  note,vel,start,dur ..."""
import sys,os,struct,faulthandler; faulthandler.enable(); faulthandler.dump_traceback_later(50,exit=True)
import numpy as np, dawdreamer as d, soundfile as sf
A=".ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+"
def enc(b):  # JUCE's own base64: least significant bits first
    n=int.from_bytes(b,"little"); bits=len(b)*8; out=[]
    v=np.unpackbits(np.frombuffer(b,np.uint8),bitorder="little"); v=np.pad(v,(0,-len(v)%6)).reshape(-1,6)
    return f"{len(b)}."+"".join(A[i] for i in v@np.array([1,2,4,8,16,32]))
def dec(s):
    n,c=s.split(".",1); v=np.array([A.index(x) for x in c],np.uint8)
    return np.packbits(((v[:,None]>>np.arange(6))&1).reshape(-1),bitorder="little").tobytes()[:int(n)]
def render(patch,length,notes,out,tmp):
    e=d.RenderEngine(48000,512); s=e.make_plugin_processor("s",r"C:\Program Files\Common Files\VST3\Surge Synth Team\Surge XT.vst3")
    f=open(patch,"rb").read(); chunk=f[60:60+struct.unpack(">I",f[56:60])[0]]; assert chunk[:4]==b"sub3"
    xml=b'<?xml version="1.0" encoding="UTF-8"?> <VST3PluginState><IComponent>'+enc(chunk).encode()+b"</IComponent></VST3PluginState>"
    open(tmp,"wb").write(b"VC2!"+struct.pack("<I",len(xml))+xml+b"\0"); s.load_state(tmp)
    e.load_graph([(s,[])]); e.render(0.5)
    for n,v,a,l in notes: s.add_midi_note(int(n),int(v),a,l)
    e.render(length); x=e.get_audio()[:2].T; sf.write(out,x,48000,subtype="FLOAT"); os.remove(tmp); return x
if __name__=="__main__":
    out,p,L=sys.argv[1],sys.argv[2],float(sys.argv[3]); notes=[tuple(float(v) for v in a.split(",")) for a in sys.argv[4:]]
    x=render(f"C:/ProgramData/Surge XT/patches_factory/{p}.fxp",L,notes,out,out+".state")
    m=x.mean(1); S=np.abs(np.fft.rfft(m))**2; f=np.fft.rfftfreq(len(m),1/48000); q=[float(np.sqrt(np.mean(m[int(i*L/8*48000):int((i+1)*L/8*48000)]**2))) for i in range(8)]
    c=np.cumsum(S)/max(S.sum(),1e-9)
    print(f"{p:32s} peak {np.abs(x).max():.2f} centre {int((f*S).sum()/max(S.sum(),1e-9)):5d} top {int(f[np.searchsorted(c,.99)]):5d} main {int(f[S.argmax()]):4d} env",*[f"{v:.3f}" for v in q])
