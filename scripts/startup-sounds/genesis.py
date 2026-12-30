"""Genesis: one long soft wind that follows the ribbon, then a glass is touched and the whole room rings."""
from desk import *
L=4.6
G,D=55,62
hz=lambda n:440*2**((n-69)/12)
ding=lambda n,**k:rec("ding.2",12*np.log2(hz(n)/535),**k)
PATH=[(.5,.2),(.74,-.4),(.9,-.6),(1.06,-.25),(1.14,.1),(1.3,.6),(1.6,.1)]  # the ribbon's head in the picture: second, side
def breeze(rise,fall,top,low=180):
    """A soft swoosh: real wind that opens and closes without an edge."""
    n=rise+fall; x=loop("wind1/wind2.wav",n,[(0,.9),(rise,1.5),(n,.8)],7)+.35*loop("rain.ogg",n,[(0,.7),(rise,1),(n,.6)],-9)
    x=sweep(x,[(0,low),(rise,top),(rise+fall*.5,top*.35),(n,low)],0); t=np.arange(len(x))/SR
    e=np.where(t<rise,np.sin(np.clip(t/rise,0,1)*np.pi/2)**3,np.cos(np.clip((t-rise)/fall,0,1)*np.pi/2)**2.5); x=x*e[:,None]
    return x/np.sqrt(np.mean(x[int((rise-.05)*SR):int((rise+.05)*SR)]**2))*.25
def mix():
    c=cues("genesis"); fly,orbit,rel=(c[k] for k in ("flyby","orbit","release"))
    d=Desk(L,"Scala Milan Opera Hall",wet=.34,room_hp=150,room_lp=6000,pre=.025)
    def blow(at,db,rise,fall,top,pans): d.put(turned(breeze(rise,fall,top),[(p[0]-at+rise,p[1]) for p in pans]),at-rise,db,0,-5)
    # The ribbon's flight, and the breath before the logo, over a warm low chord that ends where the logo is.
    blow(fly+.03,-14,1.0,.9,2400,PATH); blow(rel-.06,-17,.75,.35,2800,[(orbit,-.3),(rel,.0)])
    x=synth("Pads/MKS-70 Warm Pad",4,(43,85,0,2.6),(G,80,0,2.6),(D,70,.3,2.3)); d.put(env(sweep(x,[(0,200),(fly,700),(rel,1800)],0),[(0,0),(fly,.6),(rel-.02,1),(rel+.35,0)]),0,-13,0,-7)
    g=10**(np.interp(np.arange(d.n)/SR,[0,rel-.04,rel],[5.5,4.5,4.5])/20)[:,None]; d.dry*=g; d.send*=g
    # The logo is there: a glass is touched, and a soft weight under it, felt more than heard.
    d.peak(fx(rec("glass_04.ogg",-5),lp(6000)),rel+.008,-19,.1,-3); d.put(decay(rec("bong1",12*np.log2(hz(43)/418)),4),rel,-9,0,-4)
    d.peak(fx(rec("slam_02",-9),lp(420)),rel+.012,-13,0,-14); d.peak(fx(rec("bookPlace2",-6),lp(1600)),rel+.006,-16,0,-9)
    # The room rings: rims of glass, each one coming in by itself, a little unsteady like a finger on a rim.
    for m,db,at,p in [(55,-10,0,0),(62,-10,.03,-.35),(69,-13,.12,.45),(71,-11,.2,-.2),(78,-15,.32,.55),(83,-17,.46,-.55),(88,-21,.6,.3)]:
        x=ding(m,trim=-50); w=np.arange(len(x))/SR; rim=x*(np.clip(w/.09,0,1)**1.5*(1+.3*np.sin(2*np.pi*(4.2+p)*w)))[:,None]
        d.put(decay(rim,5),rel+at,db+6,p,-2); d.put(decay(x,.25),rel+at,db-9,p,-3)
    d.put(env(backwards(ding(79)[:int(.5*SR)]),[(0,0),(.5,1)]),rel-.5,-24,-.3,-2)
    return d,dict(lufs=-20.5,glue=-12,ratio=1.5,warm=.1,fade_from=3.6)
