"""Genesis: bright and grand. Air opens the room, a ribbon rushes past, glass and voices when the logo is there."""
from desk import *
L=4.6
IRON=["#30","#31","#32","#3.wav"]  # cast iron pans; they all ring at 228 Hz
NOTE=[196,294,330,494]             # G D E B: TeezOS's four notes
tuned=lambda hz:12*np.log2(hz/228)
ding=lambda hz,**k:rec("ding.2",12*np.log2(hz/535),**k)
def mix():
    c=cues("genesis"); up,spark,launch,fly,orbit,comp,rel,s0,s1,dusk=(c[k] for k in ("lightsUp","spark","launch","flyby","orbit","compress","release","sheenFrom","sheenTo","duskFrom"))
    d=Desk(L,"Musikvereinsaal",wet=.34,room_hp=160,room_lp=8500,pre=.022); hush=rel-.09
    # The lights come up: air, and one low chord that opens.
    x=loop("rain.ogg",hush,[(0,1)],-9); d.put(env(sweep(x,[(0,250),(up,5200),(1.4,2600),(hush,7000)],0),[(0,0),(up,1),(.9,.45),(comp,.4),(hush,.8)]),0,-28,0,-10,bed=True)
    x=synth("Pads/Flux Capacitor",3.4,(43,100,0,2.6),(50,95,0,2.6),(55,85,0.1,2.5)); d.put(env(sweep(x,[(0,200),(up,1800),(comp,1200),(hush,3500)],0),[(0,0),(up,1),(fly,.55),(comp,.5),(hush,.6)]),0,-14,0,-9,bed=True)
    x=rec("deep_rumble.ogg",12,trim=-20); d.put(env(x,[(0,0),(up,1),(1,.4),(hush,.8)]),0,-21,0,None,bed=True)
    # The point of light: a breath in, and a small bell.
    d.put(backwards(ding(784,length=.2)),spark-.2,-23,.2,-4); d.put(decay(ding(784),1.0),spark,-15,.2,-3); d.put(decay(ding(1568),.6),spark+.004,-25,.2,-3)
    # It sets off, and comes past: the ribbon is cloth, metal and wind at once.
    side=[(0,.15),(.25,-.45),(.42,-.55),(.62,0),(.78,.6),(1.1,.1)]
    d.put(rec("slam_02",-8),launch,-16,.1,-8); d.peak(turned(rec("metal_swing1",9),[(0,.2),(.4,-.5)]),launch+.12,-19,0,-6)
    n=1.25; x=loop("rain.ogg",n,[(0,.5),(fly-launch,1.5),(n,.45)],-4); d.put(turned(env(sweep(x,[(0,500),(fly-launch,9500),(n,400)],0),[(0,0),(.35,.25),(fly-launch,1),(fly-launch+.16,.4),(n,0)]),side),launch,-9,0,-6)
    x=loop("machine_06",n,[(0,.6),(fly-launch-.05,1.5),(fly-launch+.12,.95),(n,.6)],-2); d.put(turned(env(sweep(x,[(0,200),(fly-launch,2600),(n,250)],0),[(0,0),(.35,.2),(fly-launch,1),(n,0)]),side),launch,-13,0,-6)
    d.peak(rec("metal_swing1",-4),fly,-9,.05,-7); d.peak(rec("metal_swing1",3),fly+.02,-13,.2,-7)
    x=backwards(blast(-2,.5)); d.put(x[-int(.5*SR):],fly-.5,-15,-.2,-8); d.put(blast(-6,.6,2500,200),fly,-13,.1,-8)
    # Orbit: rings of glass and voices turning, faster and faster.
    x=synth("Pads/Retro Choir",3,(55,90,0,1.6),(62,85,0,1.6),(67,80,0,1.6)); d.put(circling(env(sweep(x,[(0,500),(hush-orbit,6000)],0),[(0,0),(.45,.7),(hush-orbit,1.3)]),[(0,.9),(.55,2),(1,6)],.6),orbit-.15,-18,0,-7,bed=True)
    for i in range(9):
        k=1-(1-i/9)**1.6; d.put(decay(ding([784,1176,1320,1976][i%4]*(1 if i<5 else 2)),.5),orbit+(hush-orbit-.05)*k,-27+i*.6,(-.7,.7)[i%2],-3)
    # It closes in on itself: everything played backwards, into a held breath.
    for x,db,p in [(rec("#30",tuned(196),length=.75),-14,-.25),(rec("glass_breaking",-7,length=.7),-19,.3),(blast(0,.8),-15,0),(ding(392,length=.7),-18,.1)]:
        x=backwards(x); d.put(env(x,[(0,0),(len(x)/SR*.6,.4),(len(x)/SR,1)]),hush-len(x)/SR,db,p,-6)
    d.duck([(fly-.03,-6),(rel,-10)]); d.cut(hush,rel,.0,.02)
    # The logo is there: a deep soft blow, then light.
    d.put(blast(-5,1.3,5200,200),rel,-1,0,-6); d.put(blast(3,.35,15000,1500),rel,-7,0,-6); d.put(rec("qubodupImpactMetal",-4),rel,-11,0,-5); d.put(rec("slam_02",-11),rel,-3,0,-12); d.put(rec("deathboom",4),rel,-9,0,None); d.put(rec("glass_04.ogg",-3),rel,-18,.25,-4); d.put(decay(rec("glass_breaking",-5),.9),rel+.01,-20,-.2,-3)
    x=synth("Pads/Retro Choir",3,(43,100,0,1.5),(55,95,0,1.5),(62,95,0,1.5),(64,85,0,1.5),(71,95,0,1.5)); d.put(env(x,[(0,.8),(.35,1),(.9,.6),(2,0)]),rel,-13,0,-5)
    x=synth("Pads/Winter Warmer",3.4,(43,85,0,1.9),(55,90,0,1.9),(62,85,0,1.9),(64,75,0,1.9),(71,80,0,1.9)); d.put(env(x,[(0,1),(.5,.7),(1.9,0)]),rel,-13,0,-7)
    x=synth("Basses/Rumble",3,(31,110,0,2.4)); d.put(env(x,[(0,1),(.4,.45),(1.5,0)]),rel,-14,0,None)
    for i,(hz,t) in enumerate(zip(NOTE,[0,.115,.23,.42])):
        p=(i-1.5)*.28; d.put(decay(rec(IRON[i],tuned(hz)),2.0),rel+t,-12,p,-4); d.put(decay(ding(hz*2),1.9),rel+t,-14,-p,-3); d.put(decay(rec("bong1",12*np.log2(hz/418)),1.4),rel+t,-20,p,-3)
    for i,s in enumerate([16,19,21,24,28]): d.put(decay(ding(392*2**(s/12)),.9),s0+.06+(s1-s0)*.8*i/4,-26-i*.6,-.6+i*.3,-1)
    # The lights go down.
    x=synth("Pads/Flux Capacitor",3.4,(43,100,0,2.6),(50,95,0,2.6),(55,85,0.1,2.5)); d.put(env(fx(x[int(.6*SR):],lp(500)),[(0,0),(.25,1),(1.1,0)]),dusk-.15,-15,0,-5)
    return d,dict(glue=-15,ratio=2.3,warm=.45,air=1.0,tail_cut=(hush,rel,.15),fade_from=3.7)
