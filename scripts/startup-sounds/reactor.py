"""Reactor: enormous and slow. Iron slowed down an octave, a real silence, one huge hit."""
from desk import *
L=5.7
IRON=["#30","#31","#32","#3.wav"]  # cast iron pans; they all ring at 228 Hz
NOTE=[98,147,165,247]              # G D E B: TeezOS's four notes
tuned=lambda hz:12*np.log2(hz/228)
def mix():
    c=cues("reactor"); spark,turn,locks,cal,hold,ign,retract=(c[k] for k in ("spark","turn","locks","calibrate","hold","ignite","retract"))
    doom=synth("Basses/Doomsday",3,(31,115,0,1.5),(38,90,0,1.5))
    d=Desk(L,"Derlon Sanctuary",wet=.32,room_hp=110,room_lp=5500,pre=.025)
    rum=rec("deep_rumble.ogg",7,trim=-20); d.put(env(rum,[(0,0),(.16,0),(.5,.4),(1.8,.9),(3.3,1.6)]),0,-15,0,None,bed=True)
    d.put(rec("groundhit",-7),spark,-13,0,-3); d.put(rec("bong1",-14),spark,-15,0,-3); d.put(rec("groundhit",-4,length=.1),spark+.115,-17,-.3,-3)
    x=loop("machine_11",1.25,[(0,.35),(.5,.7),(1.25,.45)],-8); d.put(env(x,[(0,0),(.5,1),(1.25,.3)]),turn,-19,0,-6,bed=True)
    x=rec("old_elevator_door",-6,trim=-45); d.put(env(x,[(0,0),(.2,1),(1.1,.6),(1.3,0)]),turn-.1,-20,-.3,-4,bed=True)
    for i,k in enumerate(locks):
        g=i*1.5-5; p=[-.4,.4,-.25,0][i]
        d.put(decay(rec(IRON[i],tuned(NOTE[i]/2),length=2.0),1.1),k,-10+g,p,-3)
        d.put(rec(["#7.wav","#5.wav","#7.wav","#5.wav"][i],-12),k,-10+g,p*.5,-5)
        d.put(blast(-1+i,.45),k,-11+g,0,-6); d.put(rec("#14",-7),k,-9+g,p,-6); d.put(rec("qubodupImpactMetal",-9,length=.2),k,-15+g,p,-6); d.put(rec("slam_02",-10),k,-9+g,0,None)
        d.put(decay(fx(fade(doom[:SR//2]),lp(900)),.5),k,-17+g,0,-6)
    # A breath drawn in: iron and thunder played backwards, ending in nothing.
    r=rec("#30",tuned(98),length=1.45)[::-1]; d.put(env(r,[(0,0),(.7,.35),(1.45,1)]),hold-1.45,-10,-.2,-4)
    r=rec("chunky",0,length=1.4)[::-1]; d.put(env(r,[(0,0),(.8,.3),(1.4,1)]),hold-1.4,-11,.2,-5)
    x=rec("recharge",trim=-70); x=x[int((5.13-1.4)*SR):]; d.put(env(x,[(0,0),(.7,.4),(1.38,1),(1.42,0)]),hold-1.4,-17,0,-6,bed=True)
    d.put(env(synth("Pads/Growth",3,(43,100,0,2.4),(50,100,0,2.4),(55,90,0,2.4)),[(0,0),(.6,.5),(1.4,1.2)]),cal,-14,0,-6,bed=True)
    x=loop("machine_06",ign-cal,[(0,.4),(1.0,.8),(1.56,1.9)],-3); d.put(env(sweep(x,[(0,250),(1.4,4500)],0),[(0,0),(1.4,1)]),cal,-18,0,-6,bed=True)
    d.duck([(k,-10) for k in locks]+[(ign,-10)]); d.cut(hold,ign,.0,.025)
    d.put(blast(-4,2.0,7000,220),ign,-1,0,-4); d.put(blast(3,.7,14000,900),ign,-6,-.1,-6); d.put(rec("qubodupImpactMetal",-7),ign,-9,.1,-5); d.put(rec("deathboom",3),ign,-6,0,None); d.put(rec("slam_02",-12),ign,-4,0,-10)
    for h,db,p in [(49,-6,0),(98,-7,-.35),(147,-10,.35),(247,-14,0)]: d.put(decay(rec("#31",tuned(h)),3.2),ign,db,p,-3)
    x=fx(doom,drive(8),lp(1800)); d.put(env(x,[(0,1),(.5,.8),(1.6,0)]),ign,-13,0,-6)
    d.put(env(synth("Pads/Flux Capacitor",3.2,(43,100,0,2),(50,90,0,2),(55,90,0,2),(59,70,0,2)),[(0,.6),(.5,1),(2.2,0)]),ign+.05,-12,0,-5)
    d.put(rec("cave_in",-5,trim=-26),ign+.12,-20,.3,-4)
    x=rec("powerdown",-7); d.put(fx(env(x,[(0,0),(.25,1),(1.5,0)]),lp(1200)),retract,-17,0,-4)
    return d,dict(glue=-15,ratio=2.6,warm=.8,tail_cut=(hold,ign,.12),fade_from=4.7)
