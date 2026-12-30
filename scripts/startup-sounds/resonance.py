"""Resonance: an old screen crackles on, a sound chip counts the glass into place, and a coin drops in."""
from desk import *
from kit import ui
L=6.9
OB="Polysynths/Oberheim Dreams"; JUNO="Polysynths/Juno-60 Strings"
STATIC=3  # dB: how strongly the old tube crackles
hz=lambda n:440*2**((n-69)/12)
T=lambda s:np.arange(int(s*SR))/SR
def norm(x): return x/max(1e-9,np.abs(x).max())
def low(f,length,rise,t60):
    """A soft push of air under a moment, gone again soon."""
    t=T(length); x=(np.sin(2*np.pi*f*t)+.3*np.sin(4*np.pi*f*t)+.08*np.sin(6*np.pi*f*t))*np.minimum(1,t/rise)**1.5*10**(-3*np.maximum(0,t-rise)/t60); return fade(norm(np.stack([x,x],1)),.05)
def air(length,seed,pts): return norm(sweep(np.random.default_rng(seed).normal(size=(int(length*SR),2)),pts,0))
def tape(x,depth=.0009):
    """The pitch leans a little, slowly, like a worn tape."""
    t=np.arange(len(x)); s=t/SR; p=np.clip(t+depth*SR*(np.sin(2*np.pi*.7*s)+.5*np.sin(2*np.pi*1.9*s+1)),0,len(x)-1); return np.stack([np.interp(p,t,x[:,k]) for k in (0,1)],1)
def chord(patch,length,notes,vel,hold,strum=0.0): return synth(patch,length,*[(n,vel,round(i*strum,3),hold) for i,n in enumerate(notes)])
def static(length,seed,density):
    """An old tube's static: hiss that beats with the mains, and small sparks on the glass."""
    r=np.random.default_rng(seed); n=int(length*SR); t=T(length); x=fx(r.normal(size=(n,2)),hp(700),lp(7500),bell(2600,5,.8)); x=x/np.abs(x).max()*(.55+.45*((t*49)%1))[:,None]
    k=np.where(r.random(n)<density/SR,r.uniform(.15,1,n)**2*r.choice([-1,1],n),0); w=r.uniform(-.8,.8,n); sparks=np.stack([k*(1-w),k*(1+w)],1)
    tick=np.exp(-np.arange(200)/22)*np.cos(np.arange(200)*.62); sparks=oaconvolve(sparks,np.stack([tick,tick],1),axes=0)[:n]
    return norm(.32*norm(x)+norm(sparks))
def degauss():
    """The coil around the tube thumps and rings down."""
    t=T(.9); a=np.exp(-t/.2); x=(np.sin(2*np.pi*49*t+2.4*a*np.sin(2*np.pi*98*t))+.6*np.sin(2*np.pi*98*t)+.25*np.sin(2*np.pi*196*t))*a*np.minimum(1,t/.005); return norm(np.stack([x,x],1))
def power(d,c):
    """The switch, TeezOS's own; the tube wakes up, crackles and hums (49 Hz is a G), and clears as the notes begin."""
    on,line,op,first=c["power"],c["line"],c["open"],c["tones"][0]; q=first-on
    d.put(ui("mechanical","toggle-on",duration=.2,echo=0),on,-11,0,-14); d.put(rec("mechanical_clicks-05",-5),on+.03,-17,0,-14)
    d.put(degauss(),on+.02,-11+STATIC*.5,0,-16)
    t=T(q+.2); x=sum(a*np.sin(2*np.pi*49*k*t+k) for k,a in [(1,1),(2,.9),(3,.45),(4,.35),(6,.18),(8,.12),(12,.07)]); d.put(env(np.stack([x,np.roll(x,31)],1)/2.8,[(0,0),(.05,1),(op-on+.15,.9),(.9,.35),(q,.12),(q+.2,0)]),on,-19+STATIC*.6,0,None)
    # A burst as the line shoots out and opens, then less and less.
    d.put(env(static(q+.25,11,170),[(0,.25),(line-on,1),(op-on,.75),(op-on+.1,1),(.6,.42),(1.1,.2),(q,.08),(q+.25,0)]),on,-19+STATIC,0,-12)
    x=fx(rec("crackleelectricityloop",-3,length=1.5),hp(500),lp(8000)); d.put(env(x,[(0,.4),(op-line,1),(.5,.45),(1.5,0)]),line,-20+STATIC,0,-10)
    x=T(.2); x=np.sin(2*np.pi*np.cumsum(220*(20**(x/.2)))/SR); d.put(env(np.stack([x,x],1),[(0,0),(.05,.5),(.16,1),(.2,0)]),line-.02,-31+STATIC*.5,0,-6)
    x=np.sin(2*np.pi*15625*T(1.2)); d.put(env(np.stack([x,x],1),[(0,0),(.08,1),(.4,.5),(1.2,0)]),line,-50,0,None)
    d.put(env(air(1.6,5,[(0,200),(.3,3200),(1.6,300)]),[(0,0),(.24,1),(.7,.3),(1.6,0)]),op-.1,-25,0,-3)
def chip(n,length,duty=.25,t60=.5,vibrato=0,to=None):
    """One voice of an old sound chip: a pulse wave, its steps rounded by the speaker of the machine."""
    t=T(length); f=hz(n)*np.ones(len(t)) if to is None else np.where(t<.028,hz(n),hz(to)); f=f*(1+vibrato*np.clip((t-.12)/.15,0,1)*np.sin(2*np.pi*6.2*t)); ph=np.cumsum(f)/SR; x=np.zeros(len(t))
    for k in range(1,40):
        if k*f.max()>14000: break
        x+=np.sin(np.pi*k*duty)/k*np.cos(2*np.pi*k*ph)
    x=np.round(norm(x)*15)/15; e=np.round(10**(-3*t/t60)*15)/15*np.minimum(1,t/.002)
    return fade(fx(np.stack([x*e,x*e],1),lp(8500),hp(180)),.01)
def fm(n,length,ratio=3.5,depth=2.2,t60=1.6):
    """The electric bell of a 32-bit console: one wave bends another."""
    t=T(length); f=hz(n); out=[]
    for c in (-.9,.9): m=np.sin(2*np.pi*(f*ratio+c)*t)*depth*np.exp(-t/.16); out.append((np.sin(2*np.pi*(f+c*.5)*t+m)+.35*np.sin(2*np.pi*(2*f+c)*t+m*.4))*10**(-3*t/t60)*np.minimum(1,t/.002))
    return fade(norm(np.stack(out,1)),.05)
def put(d,x,at,db,pan=0,send=None): d.put(x,at,db+4,pan,send)  # the ending as a whole
def echoed(d,x,at,db,pan,gap,times=3,drop=6,send=-8):
    for k in range(times+1): put(d,x if k==0 else fx(x,lp(6500/k)),at+gap*k,db-drop*k,pan*(-1)**k*(1 if k else .5),send)
def ending(d,at):
    """A coin drops in; the machine answers with one long note."""
    put(d,rec("clink3",3),at-.03,-23,-.3,-8)
    put(d,chip(86,.09,.5,.4),at,-19,0,-8); echoed(d,chip(95,1.3,.5,1.0,.004),at+.085,-18.5,.15,.17,3,7); put(d,chip(79,1.2,.25,.9),at+.085,-27,-.4,-6); put(d,fm(83,1.8,2,1,1.4),at+.085,-25,.4,-2)
    put(d,ui("arcade","unlock",[(86,0,.08),(95,.085,.5)],duration=.7),at,-26,0,-6)
def notes(d,tones,conv,lock):
    """Four notes tune the glass, one step up each time."""
    # Each group of glass gets a little run of three, as a machine counts up.
    for i,(at,run,b) in enumerate(zip(tones,((67,71,74),(69,74,78),(71,76,79),(74,79,83)),(43,50,52,55))):
        p=(-.35,.35,-.45,.45)[i]
        for k,m in enumerate(run): d.put(chip(m,.09 if k<2 else .5,.25,.35 if k<2 else .42),at+k*.05,-12.5+i*.6,p,-7)
        d.put(chip(run[2],.4,.5,.3),at+.25,-23+i*.6,-p,-3); d.put(chip(b,.28,.5,.34),at,-12,0,-14)
        d.put(ui("arcade","select",[(run[2]+12,0,.2)],duration=.3),at+.1,-22,-p,-4)
    for k in range(9): d.put(chip((72,76,79,84,74,78,81,86,90)[k],.07,.125,.2),conv+.04+k*.062,-26+k*1.2,-.6+k*.15,-4)
def mix():
    """A warm analogue pad and an old sound chip, in a very large room."""
    c=cues("resonance")
    d=Desk(L,"Large Wide Echo Hall",wet=.5,room_hp=200,room_lp=7000,pre=.03); w,tones,conv,lock,chime=c["world"],c["tones"],c["converge"],c["lock"],c["chime"]
    power(d,c)
    x=tape(chord(OB,4.2,(43,55,62,66),80,2.0)); d.put(env(sweep(x,[(0,260),(1.2,1300),(2.4,700)],0),[(0,0),(.7,1),(1.35,.8),(2.6,0)]),w-.25,-11,0,-4)
    notes(d,tones,conv,lock)
    n=lock-conv
    x=chord(JUNO,4,(48,55,64,67,74),90,.4); y=chord(JUNO,4,(50,57,66,69,74),95,.5); d.put(env(sweep(x,[(0,600),(n,2500)],0),[(0,.4),(.3,1),(.5,0)]),conv-.12,-12,0,-4); d.put(env(sweep(y,[(0,900),(n,6500)],0),[(0,0),(.2,.5),(n-.4,1.3),(n-.33,0)]),conv+.26,-3,0,-5)
    d.put(low(49,2,.03,1.9),lock,-8,0,None); d.put(rec("#7.wav",-9),lock,-25,0,-4)
    x=tape(chord(OB,5,(43,50,59,62,69),95,1.0)); d.put(env(sweep(x,[(0,3800),(1.2,900),(2.6,400)],0),[(0,1),(.7,.7),(2.7,0)]),lock,-12,0,-3)
    for k,m in enumerate((55,67,74,83)): d.put(fm(m,2.4,(1,1,2,3.5)[k],1.5,1.7),lock+k*.012,-18,(-.2,.2,-.4,.4)[k],-3)
    ending(d,chime)
    d.cut(lock-.075,lock,.25,.05)
    return d,dict(glue=-10,ratio=1.4,warm=.1,air=.5,lufs=-19.5,fade_from=5.6)
