"""Genesis: air, silk and light. Every move of the ribbon is a swoosh; the logo arrives on the widest one, with bells."""
from desk import *
L=4.6
IRON=["#30","#31","#32","#3.wav"]  # cast iron pans; they all ring at 228 Hz
NOTE=[196,294,330,494]             # G D E B: TeezOS's four notes
tuned=lambda hz:12*np.log2(hz/228)
ding=lambda hz,**k:rec("ding.2",12*np.log2(hz/535),**k)
# The ribbon's head in the picture (path.ts): second, place from left to right, distance from the camera.
HEAD=[(.5,.14,70),(.58,.11,69),(.66,-.02,64),(.74,-.23,53),(.82,-.42,39),(.9,-.49,26),(.98,-.39,16),(1.06,-.18,12),(1.14,.07,11.5),(1.22,.29,14),(1.3,.43,22),(1.38,.43,33),(1.46,.3,39),(1.54,.15,38.5),(1.62,.03,38)]
# When a strand passes in front of the sphere, and on which side.
PASSES=[(1.64,-.5),(1.97,.55),(2.09,-.6),(2.21,.6),(2.33,-.55),(2.42,.5)]
def bent(x,pts):
    """Played at a changing speed [(second, speed)]: the pitch falls as it goes past."""
    pos=np.cumsum(np.interp(np.arange(int(len(x)*1.6))/SR,[p[0] for p in pts],[p[1] for p in pts])); pos=pos[pos<len(x)-1]
    return np.stack([np.interp(pos,np.arange(len(x)),x[:,c]) for c in (0,1)],1)
def air(rise,fall,top,low=260):
    """The bright part of a swoosh: moving air that opens and closes. Its peak is at `rise`."""
    n=rise+fall; x=loop("rain.ogg",n,[(0,.7),(rise,1.25),(n,.6)],-3)
    x=fx(sweep(x,[(0,low),(rise*.6,top*.3),(rise,top),(rise+fall*.35,top*.3),(n,low)],0),hp(200))
    t=np.arange(len(x))/SR; e=np.where(t<rise,(t/rise)**2.6,np.clip(1-(t-rise)/fall,0,1)**2.2); x=x*e[:,None]; return x/np.abs(x).max()
def mix():
    c=cues("genesis"); up,spark,launch,fly,orbit,comp,rel,s0,s1,dusk=(c[k] for k in ("lightsUp","spark","launch","flyby","orbit","compress","release","sheenFrom","sheenTo","duskFrom"))
    d=Desk(L,"Scala Milan Opera Hall",wet=.24,room_hp=260,room_lp=10000,pre=.018)
    def swoosh(at,db,pans,names,semi,rise,fall,top,body=0,send=-7):
        """Real swooshes for the body, moving air for the shine, all peaking at `at` and moving along `pans` [(second, side)]."""
        for k,nm in enumerate(names):
            x=fx(rec(nm,semi+k*4,trim=-50),hp(70)); e=np.convolve(np.abs(x).max(1)[::48],np.ones(40)/40,"same").argmax()*48/SR
            x=env(x,[(0,1),(e+fall*.35,1),(e+fall*1.05,0)])  # some recordings hold a second swing
            d.peak(turned(x,[(p[0]-at+e,p[1]) for p in pans]),at,db+body-k*2.5,0,send)
        d.put(turned(air(rise,fall,top),[(p[0]-at+rise,p[1]) for p in pans]),at-rise,db,0,send)
    # The lights come up: the room itself opens with a long soft swoosh, and a warm chord.
    swoosh(up-.04,-15,[(0,-.5),(up,0),(.8,.4)],["swosh-24"],-14,.36,.5,7500,body=-1)
    warm=[(55,85,0,2.6),(62,80,0,2.6),(71,70,.1,2.5)]; x=synth("Pads/Winter Warmer",3.6,*warm); hush=rel-.05
    d.put(env(sweep(x,[(0,300),(up,2200),(1.4,1500),(hush,7000)],0),[(0,0),(up,1),(fly,.4),(comp,.6),(hush,.9)]),0,-20,0,-8,bed=True)
    d.put(decay(ding(784),1.0),spark,-19,.2,-3); d.put(decay(ding(1568),.6),spark+.004,-27,.2,-3)
    # It sets off: a quick swish, away to the left.
    swoosh(.76,-9,[(.5,.3),(.74,-.4),(.95,-.85)],["swosh-20","swosh-13"],-7,.24,.26,9000)
    # Past the camera, from left to right: the great one. Three layers of body, and its pitch drops as it goes by.
    side=[(.8,-.8),(.95,-.85),(1.06,-.35),(1.14,.15),(1.22,.6),(1.34,.9),(1.6,.5)]
    swoosh(fly-.01,-2.5,side,["swosh-24","swosh-16","swosh-15"],-15,.42,.46,13000,body=1,send=-9)
    x=rec("whoosh2_0",3,trim=-60); e=np.convolve(np.abs(x).max(1)[::48],np.ones(200)/200,"same").argmax()*48; x=x[max(0,e-int(.45*SR)):e+int(.5*SR)]
    x=bent(x,[(0,.9),(.38,1.2),(.52,.8),(1.2,.6)]); d.put(turned(env(x,[(0,0),(.3,.35),(.42,1),(.55,.5),(.9,0)]),[(p[0]-fly+.42,p[1]) for p in side]),fly-.42,-7,0,-9)
    d.peak(turned(rec("cloth1.ogg",-2),[(0,-.4),(.2,.5)]),fly+.03,-13,0,-8); d.peak(rec("metal_swing1",-2),fly,-12,.1,-9)
    # The whole flight: air that grows and brightens as the ribbon comes nearer.
    t0=HEAD[0][0]; x=loop("rain.ogg",HEAD[-1][0]-t0,[(0,.8),(fly-t0,1.3),(1.12,.8)],-6)
    x=sweep(x,[(h[0]-t0,90000/h[2]) for h in HEAD],0); d.put(turned(env(x,[(0,0)]+[(h[0]-t0,(11.5/h[2])**1.1) for h in HEAD[1:-1]]+[(1.12,0)]),[(h[0]-t0,h[1]*1.9) for h in HEAD]),t0,-9,0,-8)
    # It whips round, top right.
    swoosh(1.41,-10,[(1.25,.9),(1.41,.6),(1.6,-.2)],["swosh-17"],-4,.13,.2,11000)
    # Orbit: each strand swishes past the front of the sphere, quicker and higher every time.
    for i,(at,p) in enumerate(PASSES):
        swoosh(at,-11+i*.9,[(at-.12,-p*1.4),(at+.12,p*1.4)],[["swosh-17","swosh-22","swosh-12","swosh-20","swosh-15","swosh-22"][i]],-6+i*1.8,.15-i*.012,.17-i*.015,7500+i*1300,body=.5)
    # It draws together: one rising breath, and glass running upwards.
    x=air(hush-comp+.12,.05,14000,500); d.put(circling(x,[(0,1.2),(hush-comp,4)],.7),comp-.12,-9,0,-7)
    for i in range(10): d.put(decay(ding(784*2**([0,2,4,7,9,12,14,16,19,21][i]/12)),.5),comp+.02+(hush-comp-.05)*(i/10)**.8,-27+i*.7,(-.6,.6)[i%2],-2)
    d.duck([(fly-.05,-7),(rel,-6)]); d.cut(hush,rel,.2,.03)
    # The logo is there: the swoosh opens to both sides at once. Light, not thunder.
    for s in (-1,1): swoosh(rel+.035,-2.5,[(rel-.02,0),(rel+.12,s*.7),(rel+.7,s)],[["swosh-24","swosh-16"][s>0]],-10,.035,.85,15000,body=0,send=-5)
    d.put(rec("glass_04.ogg",2),rel,-14,.2,-4); d.put(rec("mechanical_clicks-05",3,length=.06),rel,-14,0,-8)
    x=synth("Basses/Rumble",3,(31,110,0,2.4)); d.put(decay(x,1.1),rel,-11,0,None)
    x=synth("Pads/Bell Pad",3.4,(55,100,0,2),(62,95,0,2),(64,90,0,2),(71,95,0,2)); d.put(env(x,[(0,1),(.3,.7),(1.9,0)]),rel,-7,0,-5)
    x=synth("Pads/Winter Warmer",3.4,(43,85,0,1.9),(55,90,0,1.9),(62,85,0,1.9),(64,75,0,1.9),(71,80,0,1.9)); d.put(env(x,[(0,1),(.5,.6),(1.8,0)]),rel,-9,0,-6)
    for i,(hz,t) in enumerate(zip(NOTE,[0,.115,.23,.42])):
        p=(i-1.5)*.3; d.put(decay(ding(hz*2),2.0),rel+t,-6,-p,-3); d.put(decay(ding(hz*4),1.2),rel+t,-15,p,-2); d.put(decay(rec(IRON[i],tuned(hz)),1.5),rel+t,-12,p,-4)
    # The highlight runs over the logo: one last fine swish, from left to right.
    swoosh((s0+s1)/2+.04,-12,[(s0,-.8),(s1,.8)],["swosh-20"],0,.26,.3,13000,body=-3)
    for i,s in enumerate([16,19,21,24,28]): d.put(decay(ding(392*2**(s/12)),.9),s0+.06+(s1-s0)*.8*i/4,-26-i*.6,-.6+i*.3,-1)
    # The lights go down: a long breath out.
    swoosh(dusk+.12,-19,[(dusk-.2,.3),(dusk+.7,-.3)],["swosh-24"],-16,.3,.7,3500)
    return d,dict(glue=-14,ratio=1.9,warm=.2,air=1.0,fade_from=3.8)
