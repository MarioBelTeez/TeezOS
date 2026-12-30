"""Singularity: vast, drawn in, then nothing. The deepest blow of the three, and thousands of pieces landing."""
from desk import *
L=5.4
IRON=["#30","#31","#32","#3.wav"]  # cast iron pans; they all ring at 228 Hz
NOTE=[98,147,165,247]              # G D E B: TeezOS's four notes
GRAINS=[0,7,9,12,16,19,21,24,28]   # the same notes, over three octaves
tuned=lambda hz:12*np.log2(hz/228)
ding=lambda hz,**k:rec("ding.2",12*np.log2(hz/535),**k)
def mix():
    c=cues("singularity"); wake,pull,vortex,fall,point,burst,gather,solid,s0,s1=(c[k] for k in ("wake","pull","vortex","collapse","point","burst","gather","solid","sheenFrom","sheenTo"))
    d=Desk(L,"St. Nicolaes Church",wet=.36,room_hp=110,room_lp=6500,pre=.03); r=np.random.default_rng(83)
    # The deep: a rumble far below, a wide dark chord, and specks ringing far apart.
    x=rec("deep_rumble.ogg",6,trim=-20); d.put(env(x,[(0,0),(.4,.6),(vortex,.9),(point-.1,1.4),(point,0)]),0,-16,0,None,bed=True)
    x=synth("Pads/Endgame",4,(31,100,0,3),(43,100,0,3),(50,85,0,3)); d.put(env(sweep(x,[(0,220),(vortex,900),(point,4200)],0),[(0,0),(.5,.8),(fall,1),(point-.04,1.1),(point,0)]),0,-15,0,-6,bed=True)
    for i in range(18):
        at=wake+.05+(vortex+.2-wake)*(i/18)**.8+r.uniform(0,.05); d.put(decay(ding(784*2**(r.choice(GRAINS[:7])/12)),1.1),at,-29+r.uniform(-3,3),r.uniform(-.9,.9),0)
    # Something starts to pull: iron played backwards, heavy.
    for at,hz,db,p in [(vortex,98,-13,-.4),(fall,73.5,-11,.4)]:
        x=backwards(rec("#30",tuned(hz),length=.85)); d.put(env(x,[(0,0),(.5,.35),(.85,1)]),at-len(x)/SR,db,p,-4); d.put(rec("slam_02",-12),at,-14,0,-8); d.put(rec("#5.wav",-12),at,-17,p,-4)
    # The vortex: wind and machinery running around you, faster as it falls in.
    n=point-pull; turns=[(0,.35),(vortex-pull,.8),(fall-pull,1.5),(n-.25,4.5),(n,9)]
    x=loop("rain.ogg",n,[(0,.55),(fall-pull,.9),(n,2.2)],-9); d.put(circling(env(sweep(x,[(0,300),(vortex-pull,1100),(fall-pull,2400),(n,11000)],0),[(0,0),(vortex-pull,.5),(fall-pull,.7),(n-.03,1.4),(n,0)]),turns),pull,-15,0,-7,bed=True)
    x=loop("machine_06",n,[(0,.35),(fall-pull,.7),(n-.2,1.9),(n,3.4)],-6); d.put(circling(env(sweep(x,[(0,160),(fall-pull,900),(n,6000)],0),[(0,0),(vortex-pull,.5),(n-.03,1.2),(n,0)]),turns,.6),pull,-20,0,-7,bed=True)
    x=loop("machine_11",n,[(0,.4),(fall-pull,.8),(n,2.6)],-9); d.put(circling(env(x,[(0,0),(vortex-pull,.6),(n-.03,1.2),(n,0)]),turns,.5),pull,-17,0,-7,bed=True)
    # The last second: thunder, glass and metal sucked into the point.
    for x,db,p in [(blast(-1,1.6),-12,0),(rec("glass_breaking",-10,length=1),-17,.4),(rec("#31",tuned(147),length=1),-15,-.3),(rec("recharge",trim=-70)[int(4.1*SR):int(5.12*SR)][::-1],-19,0)]:
        x=backwards(x[:int(1.0*SR)]); q=len(x)/SR; d.put(env(x,[(0,0),(q*.55,.3),(q,1)]),point-q,db,p,-7)
    # Nothing. One thin tone, from the point itself.
    d.duck([(vortex,-4),(fall,-4),(burst,-14)]); d.cut(point+.015,burst,.0,.012)
    d.put(env(ding(2352),[(0,0),(.03,1),(.17,.5),(.185,0)]),point+.01,-33,0,None)
    # It lets go.
    d.put(blast(-7,2.6,6500,160),burst,-1,0,-4); d.put(blast(2,.8,15000,900),burst,-5,0,-6); d.put(rec("deathboom",1),burst,-4,0,None); d.put(rec("slam_02",-13),burst,-4,0,-10); d.put(rec("qubodupImpactMetal",-8),burst,-9,0,-5)
    for hz,db,p in [(49,-5,0),(98,-9,-.35),(147,-12,.35)]: d.put(decay(rec("#31",tuned(hz)),3.2),burst,db,p,-3)
    x=synth("Basses/Behemoth",3,(31,110,0,1.6)); d.put(env(fx(x,hp(36),drive(6),lp(1500)),[(0,1),(.4,.6),(1.5,0)]),burst,-14,0,-8)
    # Thousands of pieces fly out and land, from wide to centre, from rough to in tune.
    kinds=[("clink3",2),("clink2",0),("glass_03",-2),("#22",7),("glass_01",0),("mechanical_clicks-05",6)]
    for i in range(110):
        k=(i+r.random())/110; at=burst+.05+(solid-burst-.05)*k**1.15; name,semi=kinds[r.integers(len(kinds))]
        d.put(decay(rec(name,semi+r.uniform(-5,5)*(1-k),length=.16),.14),at,-21-7*abs(k-.45)+r.uniform(-4,2),r.uniform(-1,1)*(1-k*.75),-5)
    for i in range(16):
        k=i/15; d.put(decay(ding(784*2**(GRAINS[i%9]/12)),.8),gather+(solid-gather)*k,-25+k*2,r.uniform(-.8,.8)*(1-k*.6),-2)
    x=synth("Pads/Retro Choir",3.4,(43,100,0,1.9),(55,95,0,1.9),(62,95,0,1.9),(64,85,0,1.9),(71,95,0,1.9)); d.put(env(sweep(x,[(0,500),(solid-burst,5000),(2,900)],0),[(0,0),(.1,.35),(solid-burst,1),(1.2,.7),(2.3,0)]),burst,-12,0,-5)
    x=synth("Pads/Flux Capacitor",3.2,(43,100,0,2),(50,90,0,2),(55,90,0,2),(59,70,0,2)); d.put(env(x,[(0,.4),(.6,1),(2.2,0)]),burst,-14,0,-6)
    # Solid: the four notes close, as one.
    d.put(rec("#7.wav",-9),solid,-13,0,-6); d.put(rec("slam_02",-9),solid,-12,0,None)
    for i,hz in enumerate(NOTE): d.put(decay(rec(IRON[i],tuned(hz*2)),1.9),solid-.24+i*.08,-12,(i-1.5)*.3,-4); d.put(decay(ding(hz*4),1.7),solid-.24+i*.08,-16,(1.5-i)*.3,-3)
    for i,s in enumerate([16,19,21,24,28]): d.put(decay(ding(392*2**(s/12)),.9),s0+.08+(s1-s0)*.8*i/4,-28-i*.6,-.6+i*.3,-1)
    return d,dict(glue=-15,ratio=2.6,warm=.8,tail_cut=(point+.015,burst,.12),fade_from=4.3)
