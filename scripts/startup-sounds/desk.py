"""A small mixing desk: recordings are placed so that their hit falls exactly on the picture's cue."""
import glob,hashlib,os,re,subprocess,sys
from pathlib import Path
import numpy as np, soundfile as sf
from scipy.signal import resample, oaconvolve, sosfiltfilt, butter
import pedalboard as pb
SR=48000
HERE=Path(__file__).parent
SCENES=HERE.parents[1]/"src/renderer/startup/scenes"
def cues(scene):
    """The animation's own moments, read from its cues.ts."""
    t=re.sub(r"/\*.*?\*/","",(SCENES/scene/"cues.ts").read_text(encoding="utf-8"),flags=re.S)
    return {k:[float(n) for n in v[1:-1].split(",")] if v[0]=="[" else float(v) for k,v in re.findall(r"(\w+):\s*(\[[^\]]*\]|[\d.]+),",t)}
def synth(patch,length,*notes):
    """A Surge XT instrument: notes are (note, velocity, start, length). Kept, so it is played only once."""
    a=[patch,str(length)]+[",".join(map(str,n)) for n in notes]; f="surge/"+hashlib.sha256("|".join(a).encode()).hexdigest()[:12]+".wav"
    if not os.path.exists(f):
        os.makedirs("surge",exist_ok=True); subprocess.run([sys.executable,str(HERE/"surge.py"),f,*a],check=True,stdout=subprocess.DEVNULL)
    return rec(f)
_all=[p.replace("\\","/") for p in glob.glob("raw/**/*.*",recursive=True)]
def find(name):
    m=[p for p in _all if name in p and p.lower().endswith((".wav",".ogg",".flac",".mp3",".aif"))]
    if not m: raise SystemExit("no recording "+name)
    return sorted(m,key=len)[0]
def rec(name,semi=0,trim=-32,length=None,pre=0.004):
    """A recording, tuned by speed, starting at its onset, loudest sample at 1."""
    p=name if name.startswith("surge/") else find(name)
    x,sr=sf.read(p,always_2d=True); x=x[:SR*2*30]
    if x.shape[1]==1: x=np.repeat(x,2,1)
    x=x[:,:2]; n=int(len(x)*SR/sr/2**(semi/12)); x=resample(x,n) if n!=len(x) else x
    x=x/np.abs(x).max(); a=np.abs(x).max(1); on=np.argmax(a>10**(trim/20)); x=x[max(0,on-int(pre*SR)):]
    if length: x=x[:int(length*SR)]
    k=min(len(x),96); x[:k]*=np.linspace(0,1,k)[:,None]; return fade(x)
def fade(x,s=0.03):
    k=min(len(x),int(s*SR)); x=x.copy(); x[-k:]*=(np.cos(np.linspace(0,np.pi,k))*.5+.5)[:,None]; return x
def decay(x,t60,hold=0.0):
    t=np.maximum(0,np.arange(len(x))/SR-hold); return x*(10**(-3*t/t60))[:,None]
def env(x,pts,at=0.0):
    t=np.arange(len(x))/SR+at; return x*np.interp(t,[p[0] for p in pts],[p[1] for p in pts])[:,None]
def loop(name,length,speed,semi=0):
    """A running machine whose speed follows the curve [(second, speed)]."""
    x=rec(name,semi,trim=-60,pre=0); c=int(min(.12*SR,len(x)//4)); w=np.linspace(0,1,c)[:,None]
    x=np.concatenate([x[-c:]*np.sqrt(1-w)+x[:c]*np.sqrt(w),x[c:-c]])
    t=np.arange(int(length*SR))/SR; pos=np.cumsum(np.interp(t,[p[0] for p in speed],[p[1] for p in speed]))%(len(x)-1)
    return np.stack([np.interp(pos,np.arange(len(x)),x[:,c]) for c in (0,1)],1)
def fx(x,*chain):
    return pb.Pedalboard(list(chain))(x.T.astype(np.float32),SR,reset=True).T.astype(np.float64)
hp=lambda f:pb.HighpassFilter(f); lp=lambda f:pb.LowpassFilter(f)
def bell(f,g,q=1): return pb.PeakFilter(f,g,q)
drive=lambda d:pb.Distortion(d)
def sweep(x,pts,at,q=.7):
    """A low-pass whose edge follows the curve, in short overlapping blocks."""
    n=2048; h=n//2; w=np.hanning(n)[:,None]; y=np.zeros((len(x)+n,2)); xx=np.pad(x,((h,n),(0,0))); f=np.fft.rfftfreq(n,1/SR)
    for i in range(0,len(x)+h,h):
        c=np.exp(np.interp((i)/SR+at,[p[0] for p in pts],np.log([p[1] for p in pts]))); g=1/np.sqrt(1+(f/c)**6)
        b=xx[i:i+n]
        if len(b)<n: break
        o=np.fft.irfft(np.fft.rfft(b*w,axis=0)*g[:,None],n,axis=0); s=i-h
        if s<0: y[:n+s]+=o[-s:]
        else: y[s:s+n]+=o[:len(y)-s]
    return y[:len(x)]
def wide(x,w):
    m=x.mean(1,keepdims=True); return m+(x-m)*w
def turned(x,pts):
    """Moves the sound from side to side along the curve [(second, -1 to 1)]."""
    t=np.arange(len(x))/SR; a=(np.interp(t,[p[0] for p in pts],[p[1] for p in pts])+1)*np.pi/4; m=x*.6+x[:,::-1]*.4
    return m*np.stack([np.cos(a),np.sin(a)],1)*np.sqrt(2)
def circling(x,speed,depth=.85,at=0.0):
    """Runs around the listener; speed is [(second, turns per second)]."""
    t=np.arange(len(x))/SR; w=np.cumsum(np.interp(t+at,[p[0] for p in speed],[p[1] for p in speed]))/SR*2*np.pi
    return turned(x,list(zip(t[::240],depth*np.sin(w)[::240])))*(1+.25*np.cos(w))[:,None]
def blast(semi,t60,top=9000,end=350):
    """An explosion: a crack, then a dark, short tail."""
    return decay(sweep(rec("chunky",semi),[(0,top),(.12,top*.35),(.7,end)],0),t60,.03)
def backwards(x): return fade(x[::-1],.004)
class Desk:
    def __init__(s,length,room,wet=1.0,room_hp=180,room_lp=9000,pre=0.012):
        s.n=int(length*SR); s.dry=np.zeros((s.n,2)); s.send=np.zeros((s.n,2)); s.bed=np.zeros((s.n,2)); s.bedsend=np.zeros((s.n,2)); s.length=length; s.layers=[]
        i,sr=sf.read(f"C:/ProgramData/Surge XT/impulses_3rdparty/Voxengo/{room}.flac",always_2d=True)
        if i.shape[1]==1: i=np.repeat(i,2,1)
        i=resample(i[:,:2],int(len(i)*SR/sr)); i=i/np.sqrt((i**2).sum(0).mean()); s.room=np.pad(i,((int(pre*SR),0),(0,0))); s.wet=wet; s.rhp,s.rlp=room_hp,room_lp
    def put(s,x,at,db,pan=0,send=None,bed=False):
        """send: how much goes to the room, in dB under the dry sound."""
        g=10**(db/20); a=(pan+1)*np.pi/4; x=x*g*np.array([np.cos(a),np.sin(a)])*np.sqrt(2)
        i=int(round(at*SR)); 
        if i<0: x=x[-i:]; i=0
        x=x[:max(0,s.n-i)]; (s.bed if bed else s.dry)[i:i+len(x)]+=x
        if send is not None: (s.bedsend if bed else s.send)[i:i+len(x)]+=x*10**(send/20)
    def peak(s,x,at,db,pan=0,send=None,bed=False):
        """Places a sound by its loudest moment, for what flies past."""
        e=np.convolve(np.abs(x).max(1)[::48],np.ones(40)/40,"same"); s.put(x[max(0,int(e.argmax()*48-at*SR)):],max(0,at-e.argmax()*48/SR),db,pan,send,bed)
    def duck(s,hits,back=.22):
        """What runs in the background makes room for every hit: [(second, dB)]."""
        t=np.arange(s.n)/SR; g=np.ones(s.n)
        for at,db in hits: g=np.minimum(g,np.where(t<at-.012,1,np.where(t<at,1-(1-10**(db/20))*np.clip((t-at+.012)/.012,0,1),1-(1-10**(db/20))*np.exp(-np.maximum(0,t-at)/back))))
        s.dry+=s.bed*g[:,None]; s.send+=s.bedsend*g[:,None]
    def cut(s,a,b,level,ramp=.02):
        t=np.arange(s.n)/SR; g=np.interp(t,[a-ramp,a,b-.002,b],[1,level,level,1])[:,None]; s.dry*=g; s.send*=g
    def master(s,out,lufs,glue=-16,ratio=2.2,warm=0,air=0,tail_cut=None,fade_from=None):
        w=oaconvolve(s.send,s.room,axes=0)[:s.n]; w=fx(w,hp(s.rhp),lp(s.rlp))*s.wet
        if tail_cut:
            t=np.arange(s.n)/SR; a,b,l=tail_cut; w*=np.interp(t,[a-.05,a+.03,b-.002,b],[1,l,l,1])[:,None]
        x=s.dry+w; x=x/np.abs(x).max()*.7
        x=fx(x,hp(28),pb.Compressor(glue,ratio,12,160))
        # Below 110 Hz in the middle: tight on speakers, nothing lost on one side.
        low=sosfiltfilt(butter(2,110,"low",fs=SR,output="sos"),x,axis=0); x=x-low+low.mean(1,keepdims=True)
        if warm: x=np.tanh(x*(1+warm))/np.tanh(1+warm)
        if air: x=fx(x,pb.HighShelfFilter(7500,air))
        f=fade_from or s.length-.9; t=np.arange(s.n)/SR; x*=np.where(t<f,1,np.cos(np.clip((t-f)/(s.length-.01-f),0,1)*np.pi)*.5+.5)[:,None]
        def limited(g):
            y=x*g; up=resample(y,len(y)*2); pk=np.maximum(np.abs(up).max(1),1e-9); c=.84
            from scipy.ndimage import minimum_filter1d,uniform_filter1d
            r=np.minimum(1,c/pk); r=minimum_filter1d(r,385); r=uniform_filter1d(r,385); return (up*r[:,None])[::2][:len(y)]
        g=1.0
        for _ in range(7):
            y=limited(g); sf.write(out,y,SR,subtype="PCM_24"); g*=10**(np.clip(lufs-loud(out)["i"],-8,8)/20)
        return y
def loud(p):
    r=subprocess.run(["ffmpeg","-hide_banner","-nostats","-i",p,"-af","ebur128=peak=true","-f","null","-"],capture_output=True,text=True).stderr
    r=r[r.rfind("Summary"):]; g=lambda k:float(re.search(k+r":\s+(-?[\d.]+)",r).group(1)); return dict(i=g("I"),lra=g("LRA"),peak=g("Peak"))
