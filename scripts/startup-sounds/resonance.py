"""Resonance: an old screen comes on, and its mains hum turns out to be a G. Four notes tune a world of glass."""
from desk import *
from kit import ui
L=6.9
THIRD="../patches_3rdparty"
WINE=THIRD+"/Dan Maurer/Pads/Fingers On Wine Glass"; SWELL=THIRD+"/Databroth/Pads/Crangellis"; WARM="Pads/MKS-70 Warm Pad"; TONE="Pads/Chowning"
hz=lambda n:440*2**((n-69)/12)
T=lambda s:np.arange(int(s*SR))/SR
def norm(x): return x/max(1e-9,np.abs(x).max())
def crystal(n,length=3.0,bright=1.0,seed=0):
    """Struck glass: each partial is two, a hair apart, so it shimmers and slowly turns from side to side."""
    t=T(length); f=hz(n); r=np.random.default_rng(int(n)+seed); L_,R=np.zeros(len(t)),np.zeros(len(t))
    for ratio,a,d in [(1,1,2.6),(2.32,.34*bright,1.5),(4.25,.2*bright,.8),(6.63,.1*bright,.45),(9.38,.05*bright,.25)]:
        if f*ratio>17000: continue
        beat=r.uniform(.5,1.6); p=r.uniform(0,6.28,2); e=10**(-3*t/d)*a
        L_+=e*(np.sin(2*np.pi*f*ratio*t+p[0])+.7*np.sin(2*np.pi*(f*ratio+beat)*t+p[1])); R+=e*(.7*np.sin(2*np.pi*f*ratio*t+p[0])+np.sin(2*np.pi*(f*ratio+beat)*t+p[1]+1.1))
    x=np.stack([L_,R],1); x[:72]*=np.linspace(0,1,72)[:,None]; return fade(norm(x),.1)
def swell(f,length,rise,fall,parts=((1,1),(2,.25),(3,.08))):
    """A soft low push of air."""
    t=T(length); x=sum(a*np.sin(2*np.pi*f*k*t) for k,a in parts)*np.minimum(1,t/rise)**1.5*np.exp(-np.maximum(0,t-rise)/fall); return fade(norm(np.stack([x,x],1)),.05)
def hum(length):
    """The mains: 49 Hz is a G."""
    t=T(length); x=sum(a*np.sin(2*np.pi*49*k*t+k) for k,a in [(1,1),(2,.8),(3,.35),(4,.3),(6,.14),(8,.1),(12,.05)])*(1+.06*np.sin(2*np.pi*6.1*t)); return norm(np.stack([x,np.roll(x,37)],1))
def degauss(length=.75):
    """The coil of a tube wakes up."""
    t=T(length); a=np.exp(-t/.17); x=(np.sin(2*np.pi*49*t+2.2*a*np.sin(2*np.pi*98*t))+.5*np.sin(2*np.pi*98*t))*a*np.minimum(1,t/.006); return norm(np.stack([x,x],1))
def air(length,seed,pts):
    x=np.random.default_rng(seed).normal(size=(int(length*SR),2)); return norm(sweep(x,pts,0))
def wow(x,depth=.0011):
    """A very old tape: the pitch leans a little, slowly."""
    t=np.arange(len(x)); s=t/SR; p=np.clip(t+depth*SR*(np.sin(2*np.pi*.7*s)+.5*np.sin(2*np.pi*1.9*s+1)),0,len(x)-1); return np.stack([np.interp(p,t,x[:,k]) for k in (0,1)],1)
def mix():
    c=cues("resonance"); on,line,op,world,tones,conv,lock,settle_,mem,chime,g0,g1=(c[k] for k in ("power","line","open","world","tones","converge","lock","settle","memory","chime","glintFrom","glintTo"))
    d=Desk(L,"Large Wide Echo Hall",wet=.42,room_hp=140,room_lp=8200,pre=.022); r=np.random.default_rng(19)
    # Power on: a relay, the coil, a crackle, and a tone almost too high to hear.
    d.put(rec("mechanical_clicks-05",-2),on,-13,0,-12); d.put(rec("mechanical_clicks-05",-9),on+.045,-19,0,-10); d.put(degauss(),on+.02,-12,0,-14)
    # TeezOS's own switch and wake-up cues, the second one tuned to climb onto G.
    d.put(ui("mechanical","toggle-on",duration=.2,echo=0),on,-14,0,-10); d.put(ui("scifi","wake",[(43,0,.5,1,67),(55,.12,.4,.4,79)],duration=.75,echo=.1),line-.02,-19,0,-3)
    x=hum(2.2); d.put(env(x,[(0,0),(.05,.55),(.5,1),(1.3,.45),(2.2,0)]),on,-24,0,None,bed=True)
    x=np.sin(2*np.pi*15625*T(.9)); d.put(env(np.stack([x,x],1),[(0,0),(.06,1),(.4,.5),(.9,0)]),line,-54,0,None)
    x=fx(air(.5,3,[(0,9000),(.5,4000)]),hp(2500)); x*=(r.random((len(x)//96+1,1))>.86).repeat(96,0)[:len(x)]; d.put(env(x,[(0,1),(.12,.5),(.5,0)]),line,-33,0,-8)
    x=T(.17); x=np.sin(2*np.pi*np.cumsum(180*(14**(x/.17)))/SR); d.put(env(np.stack([x,x],1),[(0,0),(.03,.6),(.13,1),(.17,0)]),line,-31,0,-6)
    # The line opens: the hall behind the glass is suddenly there.
    d.put(swell(49,1.2,.09,.3),op-.03,-12,0,-9); d.put(env(air(1.3,5,[(0,250),(.22,5200),(1.3,500)]),[(0,0),(.16,1),(.5,.35),(1.3,0)]),op-.04,-29,0,-3)
    d.put(ui("cinematic","expand",duration=1.1,noise=.3,brush=.35,panFrom=-.4,panTo=.4),op-.02,-10,0,-4)
    x=backwards(crystal(79,.5)); d.put(x,op+.1-.5,-23,0,-4)
    # Wonder: E minor with a ninth, warm and far away, and glass ringing at great distances.
    a=world-.28; n=conv-a+.6
    x=wow(synth(WARM,4.2,(40,80,0,2.5),(52,85,0,2.5),(59,85,0,2.5),(62,80,0,2.5),(66,75,0,2.5))); d.put(env(sweep(x,[(0,420),(tones[0]-a,2300),(n,900)],0),[(0,0),(.35,.8),(tones[0]-a,1),(tones[2]-a,.45),(n,0)]),a,-6.5,0,-6,bed=True)
    x=wow(synth(WINE,4,(71,80,0,2.2),(78,75,.3,2),(86,60,.6,1.8))); d.put(env(x,[(0,0),(.5,.6),(1.2,1),(2.2,0)]),a+.1,-17,0,-3,bed=True)
    for at,n2,p,db in [(.74,83,-.8,-24),(.98,90,.7,-28),(1.17,86,.35,-25),(1.36,95,-.55,-30),(1.55,88,.85,-26),(1.68,78,-.3,-25)]: d.put(crystal(n2,2.2,.6),at,db+6,p,1); d.put(ui("glass","focus",[(n2,0,.5)],duration=.7,noise=.01),at,db+3,-p,2)
    # Something large and near passes by, twice.
    for at,p0,p1,s in [(1.0,-.2,-1,8),(1.42,.15,1,9)]:
        x=env(air(.9,s,[(0,180),(.45,900),(.9,150)]),[(0,0),(.45,1),(.9,0)]); d.put(turned(x,[(0,p0),(.6,p1)]),at-.45,-21,0,-8)
    # Resonance: G D E B. Each has a body, a glass and a floor that carries it.
    end=lock-.02
    for i,(at,n2,b) in enumerate(zip(tones,(67,74,76,83),(43,50,52,47))):
        s=(-.35,.35,-.5,.5)[i]; q=end-at
        x=synth(TONE,4,(n2,100,0,2.4),(n2-12,95,0,2.4)); d.put(env(wow(x),[(0,.75),(.12,1),(q*.6,.6),(q,1.15),(q+.25,0)]),at,-13.5,s*.6,-5)
        d.put(crystal(n2+12,3),at,-14+i*.4,s,-1); d.put(crystal(n2+24,2,.5),at+.012,-25,-s,1)
        x=synth(WINE,4,(n2,95,0,2.4),(n2+12,85,0,2.4)); d.put(env(x,[(0,0),(.2,.6),(q,1),(q+.2,0)]),at,-20,-s,-3)
        d.put(swell(hz(b),1.1,.02,.32),at,-12.5,0,-11); d.put(swell(hz(b-12) if b>45 else hz(b),.8,.015,.2,((1,1),)),at,-13,0,None)
        d.put(ui("glass","connect",[(n2+12,0,.9),(n2+19,.05,.7,.3)],duration=1.3,echo=.12),at,-19,-s*.7,0); d.put(ui("dreamy","select",[(n2,0,.9)],duration=1.2),at,-20,s,-2)
        # Its ring runs out over the floor.
        x=env(air(.7,20+i,[(0,3200),(.7,500)]),[(0,0),(.03,1),(.7,0)]); d.put(x,at,-31,0,-2)
        for k in range(5): d.put(decay(rec("clink3",r.uniform(5,10),length=.2),.12),at+.1+k*.05+r.uniform(0,.03),-38+r.uniform(-3,2),r.uniform(-1,1),0)
    # Crystallisation: C, then D under everything, and the glass comes closer.
    n=lock-conv
    x=synth(SWELL,4,(48,85,0,.4),(55,85,0,.4),(64,85,0,.4),(71,80,0,.4),(50,90,.4,.4),(57,85,.4,.4),(66,85,.4,.4),(74,85,.4,.4)); d.put(env(sweep(x,[(0,700),(n,7500)],0),[(0,.15),(n*.5,.55),(n-.05,1.5),(n,0)]),conv,-8.5,0,-5)
    x=synth(WARM,4.2,(36,90,0,.42),(48,85,0,.42),(38,95,.4,.4),(50,90,.4,.4)); d.put(env(x,[(0,.3),(.1,.8),(n-.04,1.4),(n,0)]),conv,-9.5,0,-9)
    x=backwards(crystal(79,.9)+.6*np.pad(crystal(86,.8),((int(.1*SR),0),(0,0)))[:int(.9*SR)]); d.put(x,lock-.9,-14,0,-4)
    for k,n2 in enumerate((79,83,86,88,91,95,98)): d.put(crystal(n2,1.6,1.2),lock-.31+k*.044,-18+k*.5,-.75+k*.25,-1); d.put(ui("glass","snap",[(n2,0,.12)],duration=.22,echo=0),lock-.31+k*.044,-21+k*.5,-.75+k*.25,-3); d.put(decay(rec("clink2",4+k),.08),lock-.31+k*.044,-31,-.75+k*.25,-6)
    d.duck([(at,-3.5) for at in tones]+[(lock,-9)],.35)
    # One logo, of heavy glass, in a wide G major.
    d.put(ui("cinematic","lock",duration=.5),lock,-8,0,-5); d.put(ui("studio","complete",[(67,0,.9),(74,.0,.9,.6),(83,.0,.9,.4)],duration=1.3),lock,-13,0,-2)
    d.put(rec("#7.wav",-7),lock,-21,0,-4); d.put(rec("glass_01",-9),lock,-19,0,-5); d.put(swell(49,2.4,.03,.7),lock,-6.5,0,-12); d.put(swell(98,1.6,.02,.4),lock,-12,0,-9)
    x=wow(synth(WARM,5,(43,95,0,1.0),(50,85,0,1.0),(55,90,0,1.0),(59,85,0,1.0),(62,85,0,1.0),(69,75,0,1.0))); d.put(env(sweep(x,[(0,4200),(1.2,1100),(2.6,500)],0),[(0,1),(.6,.8),(2.6,0)]),lock,-11,0,-4)
    x=synth(WINE,5,(67,95,0,1.1),(74,90,0,1.1),(83,85,0,1.1),(86,70,0,1.1)); d.put(env(x,[(0,.3),(.15,1),(.8,.7),(2.4,0)]),lock,-17,0,-1)
    for n2,p in [(67,-.4),(74,.4),(83,0)]: d.put(crystal(n2,3),lock,-17,p,-1)
    # Memory: the four notes once more, small and clear, and the last colour along the edge.
    for i,n2 in enumerate((79,86,88,95)): at=chime+i*.095; d.put(crystal(n2,3.2,1.1),at,-11.5-i*.3,(-.35,.3,-.15,.1)[i],1); d.put(crystal(n2+12,2,.4),at+.006,-25,(.35,-.3,.15,-.1)[i],2)
    d.put(ui("glass","achievement",[(79,0,.7),(86,.095,.7,.9),(88,.19,.7,.9),(95,.285,1,.9)],duration=1.7,echo=.14),chime,-17,0,1)
    x=fx(air(g1-g0+.1,41,[(0,5000),(.3,11000),(.6,7000)]),hp(4200)); d.put(turned(env(x,[(0,0),(.25,1),(g1-g0,.2),(g1-g0+.1,0)]),[(0,-.9),(g1-g0,.9)]),g0,-37,0,0)
    for i in range(9): d.put(crystal(91+(0,4,7,9,12,7,12,16,19)[i],1.2,.3),g0+i*.052,-33+(i<5)*i*.5,-.8+i*.2,1)
    return d,dict(glue=-13,ratio=1.7,warm=.15,air=1,lufs=-18.5,fade_from=5.5)
