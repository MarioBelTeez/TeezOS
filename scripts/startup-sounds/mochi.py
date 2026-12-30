"""Mochi: a toy box. Taps on glass, pops, springs, a music box jingle, and her own voice.

`python mochi.py voices` records her lines again (see README.md, "Mochi's voice"). MOCHI_VOICE and MOCHI_BAND choose another singer or band to compare.
"""
import json,os,urllib.parse,urllib.request
from desk import *
L=7.75
VOICE=os.environ.get("MOCHI_VOICE","mao"); BAND=os.environ.get("MOCHI_BAND","toys")
SINGERS=dict(mao=888753760,maosweet=888753762,kohaku=1878365376,kohakusweet=1878365377)
#        line          text        singer's style, how lively, how much higher (semitones)
LINES=dict(mao=dict(hello=("やっほー！","mao",1,.6),gasp=("えっ！？","mao",1,1),phew=("はぁ…","mao",1,1),heave=("よいしょ！","mao",1,1),tada=("じゃーん！","maosweet",1,1),giggle=("えへへっ！","mao",1,1.2)),
           kohaku=dict(hello=("やっほーっ！！","kohaku",1.6,1),gasp=("えっ！？","kohaku",1,1.6),phew=("はぁ…","kohakusweet",1,1),heave=("よいしょ！","kohaku",1.6,1),tada=("じゃじゃーん！","kohakusweet",1.6,1),giggle=("えへへっ！","kohakusweet",1.6,1)))
def voices():
    def post(p,q,body=None):
        r=urllib.request.Request("http://127.0.0.1:10101"+p+"?"+urllib.parse.urlencode(q),data=json.dumps(body).encode() if body else b"",headers={"Content-Type":"application/json"},method="POST"); return urllib.request.urlopen(r,timeout=60).read()
    os.makedirs("raw/mochi-voice",exist_ok=True)
    for who,lines in LINES.items():
        for k,(text,style,lively,_) in lines.items():
            q=json.loads(post("/audio_query",dict(text=text,speaker=SINGERS[style]))); q.update(intonationScale=lively,tempoDynamicsScale=1.2 if lively>1 else 1,prePhonemeLength=.05,postPhonemeLength=.12,outputSamplingRate=44100)
            open(f"raw/mochi-voice/{who}-{k}.wav","wb").write(post("/synthesis",dict(speaker=SINGERS[style]),q))
def says(k):
    x=rec(f"mochi-voice/{VOICE}-{k}.wav",LINES[VOICE][k][3],trim=-30)
    x=fx(x,hp(170),bell(320,-2),pb.Compressor(-22,3.5,2,80),bell(3200,2.5,.8),pb.HighShelfFilter(8000,3)); return fade(np.tanh(x/np.abs(x).max()*1.1)/np.tanh(1.1))
def aside(d,parts):
    """Everything steps back while she speaks: [(from, to, dB)]."""
    t=np.arange(d.n)/SR; g=np.ones(d.n)
    for a,b,db in parts: g*=1-(1-10**(db/20))*np.clip(np.minimum((t-a)/.05,(b+.12-t)/.12),0,1)
    for x in (d.dry,d.send,d.bed,d.bedsend): x*=g[:,None]
N=lambda s:int(s*SR)
T=lambda s:np.arange(N(s))/SR
two=lambda x:fade(np.stack([x,x],1)/max(1e-9,np.abs(x).max()),.01)
hz=lambda n:440*2**((n-69)/12)
def struck(n,parts,length=1.4,hit=.0):
    """Bars and bells: parts are (ratio, level, seconds to die)."""
    t=T(length); f=hz(n); x=sum(a*np.sin(2*np.pi*f*r*t+i)*10**(-3*t/d) for i,(r,a,d) in enumerate(parts) if f*r<19000)
    if hit: x=x+hit*np.random.default_rng(int(n*10)).normal(size=len(t))*np.exp(-t/.0018)
    x[:24]*=np.linspace(0,1,24); return two(x)
toy=lambda n:struck(n,[(1,1,.75),(2.01,.28,.4),(3.9,.42,.3),(5.6,.2,.16),(9.2,.12,.07)],.9,.5)       # toy piano: a rod and a wooden hammer
glock=lambda n:struck(n,[(1,1,1.5),(2.756,.32,.6),(5.404,.16,.25),(8.93,.06,.1)],1.7,.12)
wood=lambda n:struck(n,[(1,1,.32),(3.93,.3,.1),(9.6,.12,.04)],.5,.25)                               # marimba
def pizz(n,bright=.5):
    """A plucked string (Karplus-Strong)."""
    f=hz(n); p=int(SR/f); r=np.random.default_rng(int(n)); b=r.uniform(-1,1,p); b=np.convolve(np.r_[b,b,b],np.ones(5)/5,"same")[p:2*p]; o=np.zeros(N(.7)); 
    for i in range(0,len(o),p):
        o[i:i+p]=b[:len(o[i:i+p])]; b=.982*(bright*b+(1-bright)*np.roll(b,1))
    return two(o*np.exp(-T(.7)/.2))
def slide(pts,length,shake=0,rate=7,breath=.03,shape=1.0):
    """A slide whistle along [(second, Hz)]."""
    t=T(length); f=np.exp(np.interp(t,[p[0] for p in pts],np.log([p[1] for p in pts])))*(1+shake*np.sin(2*np.pi*rate*t)); ph=2*np.pi*np.cumsum(f)/SR
    x=np.sin(ph)+.18*np.sin(2*ph)+.07*np.sin(3*ph); g=np.random.default_rng(4).normal(size=len(t)); g=g-np.convolve(g,np.ones(9)/9,"same"); x=x+breath*g
    return two(x*np.minimum(1,t/.012)*np.minimum(1,(length-t)/.03)**shape)
def boing(f,length=.6,wob=19,deep=.42,rise=.35):
    """A ruler on a table edge: the pitch flutters, slower and slower."""
    t=T(length); k=np.exp(-t/(length*.36)); fr=f*(1+rise*t/length)*(1+deep*k*np.sin(2*np.pi*np.cumsum(wob*(1+.7*(1-k)))/SR)); ph=2*np.pi*np.cumsum(fr)/SR
    return two((np.sin(ph)+.5*np.sin(2*ph+1)+.33*np.sin(3*ph)+.16*np.sin(5*ph))*np.exp(-t/(length*.3))*np.minimum(1,t/.002))
def bloop(a,b,length=.11):
    t=T(length); ph=2*np.pi*np.cumsum(a*(b/a)**(t/length))/SR; return two(np.sin(ph)*np.sin(np.pi*np.minimum(1,t/length))**.6)
def chip(n,length=.09,duty=.25):
    t=T(length); x=(np.mod(t*hz(n),1)<duty)*2.0-1; return fx(two(x*np.exp(-t/.05)),lp(6500),hp(300))
def thump(f=62,length=.3,click=.25):
    t=T(length); ph=2*np.pi*np.cumsum(f*(1+2.4*np.exp(-t/.018)))/SR; return two(np.sin(ph)*np.exp(-t/.085)+click*np.random.default_rng(1).normal(size=len(t))*np.exp(-t/.003))
def shaker(length=.06):
    t=T(length); return fx(two(np.random.default_rng(int(length*1e4)).normal(size=len(t))*np.exp(-t/.016)),hp(6000))
pops=["pop-sounds/pop1.","pop-sounds/pop3.","pop-sounds/pop5.","pop-sounds/pop6.","pop-sounds/pop7."]
pop=lambda i,semi=0:rec(pops[i%5],semi)
SCALE=[67,69,71,74,76]                       # G A B D E: nothing in it can clash
up=lambda i,base=0:base+SCALE[i%5]+12*(i//5)
def mix():
    c=cues("mochi"); d=Desk(L,"Small Drum Room",wet=.3,room_hp=260,room_lp=9500,pre=.012); r=np.random.default_rng(7)
    lead=toy if BAND=="toys" else glock; E=.16   # one eighth: the cues from "land" to "slip" lie on this beat
    sparkle=lambda at,n,db,lift=0,pan=0: [d.put(glock(up(i+lift,12)),at+i*.032+r.uniform(0,.006),db-i*.35,pan+(-1)**i*.35,-3) for i in range(n)]
    # Knock, knock: on glass, from the inside.
    for at,semi,p in [(c["knock1"],0,-.3),(c["knock2"],2.5,.28)]:
        d.put(fx(rec("glass_01",semi-5,length=.3),lp(5200)),at,-9,p,-2); d.put(wood(74+semi),at,-13,p,-3); d.put(thump(150,.12,.1),at,-15,p,-8); d.put(glock(91+semi*2),at+.012,-27,p,0)
    # Two ears, two eyes, two blinks, a look to each side.
    d.put(bloop(260,620,.12),c["ears"]+.02,-13,-.2,-4); d.put(bloop(320,760,.11),c["ears"]+.13,-14,.2,-4); d.put(fx(slide([(0,300),(.2,560)],.22),lp(3000)),c["ears"],-27,0,-4)
    d.put(slide([(0,420),(.16,840)],.18,breath=.05),c["eyes"],-21,0,-5); d.put(pop(0,3),c["eyes"]+.1,-13,0,-6)
    for at,n in [(c["blink1"],93),(c["blink2"],96)]: d.put(wood(n),at,-16,0,-4); d.put(shaker(.03),at,-25,0,None)
    d.put(pizz(67),c["lookLeft"],-10,-.6,-6); d.put(pizz(71),c["lookLeft"]+.07,-12,-.6,-6); d.put(pizz(74),c["lookRight"],-10,.6,-6); d.put(pizz(71),c["lookRight"]+.07,-12,.6,-6)
    # "!"
    d.put(glock(91),c["notice"],-11,.25,-2); d.put(glock(95),c["notice"]+.045,-11,.3,-2); d.put(chip(86,.07),c["notice"],-23,.2,-6); d.put(pop(2,5),c["notice"]+.01,-12,0,-8)
    d.put(slide([(0,700),(.11,330)],.12),c["jump"]-.13,-20,0,-6)
    # She jumps in: spring, burst of paper, a run up the scale.
    j,land=c["jump"],c["land"]
    d.put(boing(190,.42,24,.35,1.6),j,-10,0,-7); d.put(rec("door spring - Region #5",3),j,-15,0,-6); d.peak(rec("whoosh.wav",-2),j+.08,-12,0,-6); d.put(rec("3pops/pop3",-3),j+.02,-7,0,-4)
    for i in range(9): d.put(lead(up(i)),j+.02+i*.027,-14+i*.5,-.5+i*.12,-5)
    for i in range(14): d.put(pop(i,r.uniform(-3,8)),j+.06+i*.028+r.uniform(0,.02),-21+r.uniform(-3,2),r.uniform(-.9,.9),-5)
    # The tune: eight eighths, cut off by the accident.
    tune=[(0,79),(1,83),(2,86),(3,83),(4,88),(5,86),(5.5,83),(6,86),(7,91)]; bass=[(0,43),(1,55),(2,52),(3,55),(4,48),(5,55),(6,50),(7,54)]; chords=[(1,(67,71,74)),(3,(67,71,76)),(5,(67,72,76)),(7,(66,69,74))]
    for i,n in tune: at=land+i*E; d.put(lead(n),at,-8.5,-.08,-7,bed=True); d.put(glock(n+12),at,-22,.25,-3,bed=True)
    for i,n in bass: d.put(pizz(n,.62),land+i*E,-7.5,0,-12,bed=True); d.put(wood(n+12),land+i*E,-15,0,-10,bed=True)
    for i,ch in chords:
        for k,n in enumerate(ch): d.put(pizz(n),land+i*E,-16,-.4+k*.4,-6,bed=True)
    for i in range(9): d.put(shaker(.05),land+i*E,-22 if i%2 else -26,.35,None,bed=True); 
    for i in (0,2,4,6): d.put(thump(64),land+i*E,-10,0,None,bed=True)
    for i in (1,3,5,7): d.put(fx(rec("3pops/pop1",7),hp(900)),land+i*E,-17,-.15,-8,bed=True)
    d.put(boing(150,.3,26,.2,.2),land,-17,0,-8)
    # A wink; then her window pops up.
    sparkle(c["wink"]+.03,6,-17,2,.3); d.put(chip(98,.05),c["wink"],-27,.3,-8); d.put(pop(1,6),c["wink"],-12,.2,-7)
    d.put(rec("bubbles-single2",4),c["present"]+.01,-13,-.35,-6); sparkle(c["present"]+.08,5,-20,4,-.4)
    # It slides out... and time stops.
    s,x0=c["slip"],c["shock"]
    d.put(slide([(0,1500),(x0-s,430)],x0-s+.01,.02,24),s,-13,-.3,-6); d.cut(x0-.008,x0+.0,.0,.006)
    for n,db in [(50,-8),(56,-10),(62,-13)]: d.put(pizz(n,.8),x0+.004,db,0,-4); d.put(struck(n,[(1,1,.7),(2,.6,.5),(3,.4,.4),(4.1,.25,.3)],.8),x0+.004,db-5,0,-3)
    d.put(thump(55,.35),x0+.004,-8,0,-10); d.put(struck(100,[(1,1,.5),(1.5,.4,.4)],.5),x0+.09,-25,.5,0); d.put(bloop(1500,700,.09),x0+.14,-20,.55,-4)
    for i in range(3): d.put(wood(98),x0+.12+i*.065,-25,-.4,-6)
    # The dive: legs like a drum roll, a run up, wind.
    v,k=c["dive"],c["catch"]; n=8
    d.peak(rec("whoosh2",-3),v+.12,-8,.3,-6); d.put(slide([(0,500),(k-v,1500)],k-v,.03,30),v,-21,.2,-6)
    for i in range(n): d.put(pizz(62+i*1.5,.55),v+i*(k-v)/n,-11+i*.4,.6-i*.13,-7); d.put(wood(86+(i%2)*3),v+i*(k-v)/n,-19,.5-i*.1,-7)
    # Caught!
    d.put(rec("3pops/pop2",-4),k,-6,-.2,-5); d.put(boing(230,.5,17,.36,.1),k+.01,-10,-.2,-6); d.put(thump(70,.25),k,-9,0,None); d.put(glock(86),k+.05,-14,-.2,-2); d.put(glock(91),k+.11,-14,-.1,-2)
    d.put(slide([(0,900),(.25,520)],.26,.03,6,.08),c["sigh"]+.02,-25,0,-3); d.put(bloop(900,1300,.07),c["sigh"]+.1,-22,.3,-5)
    # Magic: a music box winds upwards, air gathers, stars.
    g,o,p,f,b=(c[q] for q in ("magic","open","push","fill","burst")); m=int((p-g)/.045)
    for i in range(m): d.put(glock(up(i%5+i//3,0 if i%2 else 12)),g+i*.045,-20+i*.45,.6*np.sin(i*1.1),-2)
    q=synth("Pads/Retro Choir",2.4,(67,90,0,1.0),(71,85,0,1.0),(74,90,0,1.0),(79,80,0,1.0)); d.put(env(sweep(q,[(0,700),(b-g,7000)],0),[(0,0),(.12,.35),(b-g-.06,1),(b-g-.02,0)]),g,-15,0,-5)
    q=backwards(rec("wind1",12,length=.8)); d.put(env(sweep(q,[(0,900),(.8,9000)],0),[(0,0),(.8,1)]),f-.72,-21,0,-6)
    d.put(glock(95),o,-11,-.3,-1); d.put(glock(98),o+.04,-11,.3,-1); sparkle(o+.05,5,-19,5); d.put(pop(3,2),o,-14,0,-6)
    # Push: off it goes, and the heart swells like a bubble about to pop.
    d.peak(rec("whoosh.wav",-4),p+.07,-9,0,-5); d.put(boing(260,.3,28,.25,1.4),p,-15,0,-8)
    d.put(env(slide([(0,170),(b-p-.05,980)],b-p-.03,.05,26,.02),[(0,.2),(b-p-.05,1)]),p,-13,0,-6); d.put(rec("bubbles-single1",-3),f,-11,0,-5)
    d.cut(b-.028,b,.0,.012)
    # Ta-dah! TeezOS's four notes, G D E B, on toy bells over a warm chord, and paper everywhere.
    d.put(rec("3pops/pop1",-7),b,-3,0,-3); d.put(rec("chunky",9,length=.5),b,-15,0,-5); d.put(thump(52,.45),b,-5,0,-14); d.put(rec("bell_ding2",-.8),b+.01,-20,0,-3)
    for i,n in enumerate([79,86,88,95]): at=b+i*E; d.put(lead(n),at,-6,(i-1.5)*.2,-4); d.put(glock(n),at,-9,(1.5-i)*.25,-1); d.put(glock(n+12),at+.006,-19,.3,0); d.put(toy(n-12),at,-14,0,-6)
    for i,n in [(0,43),(2,50),(4,52),(6,43),(7,50)]: d.put(pizz(n,.62),b+i*E,-7,0,-12,bed=True); d.put(thump(64),b+i*E,-12,0,None,bed=True)
    for i,ch in [(0,(67,71,74)),(1,(67,71,74)),(3,(66,69,74)),(4,(67,71,76)),(5,(67,71,76)),(7,(67,72,76))]:
        for j2,n in enumerate(ch): d.put(pizz(n),b+i*E,-15,-.4+j2*.4,-5,bed=True)
    for i in range(1,8): d.put(shaker(.05),b+i*E,-24,.35,None,bed=True)
    q=synth("Pads/Retro Choir",3.4,(55,85,0,1.5),(67,90,0,1.5),(71,85,0,1.5),(74,90,0,1.5),(81,70,0,1.5)); d.put(env(sweep(q,[(0,5500),(1.4,1600)],0),[(0,1),(.7,.7),(1.7,0)]),b,-17,0,-5,bed=True)
    for i in range(34): a=r.random()**1.5; d.put(pop(i,r.uniform(-4,9)),b+.02+a*.75,-20-a*7+r.uniform(-2,2),r.uniform(-1,1),-4)
    for i in range(16): a=r.random(); d.put(glock(up(int(r.integers(3,12)),12)),b+.06+a*.7,-28-a*4,r.uniform(-.9,.9),0)
    d.put(boing(175,.55,15,.3,.1),b+.06,-15,0,-7)
    # She leans on it; a crown lands.
    d.put(pop(4,-5),c["lean"],-11,.1,-6); d.put(boing(300,.22,30,.2,.1),c["lean"]+.12,-20,0,-8); d.put(fx(rec("cloth",0,length=.25),hp(500)),c["lean"]+.1,-22,0,-8)
    for i,n in enumerate([91,95,98]): d.put(glock(n),c["crown"]+.05+i*.05,-15,.2,-1)
    # A heart for you: two beats, then it floats up.
    h,u,e2,z,w=(c[q] for q in ("heart","duck","ears2","gone","wipe"))
    d.put(pop(0,8),h,-10,-.25,-6); d.put(thump(80,.16,.05),h+.08,-12,0,None); d.put(thump(80,.16,.05),h+.2,-14,0,None); sparkle(h+.03,7,-18,3,-.2)
    for i in range(8): d.put(glock(up(i+2)),h+.12+i*.055,-22+i*.3,-.3+i*.05,-1)
    d.put(slide([(0,880),(.13,360)],.14),u,-17,0,-6); d.put(pop(1,-4),u+.09,-11,0,-6)
    d.put(bloop(700,1100,.06),e2+.02,-17,-.12,-5); d.put(bloop(780,1240,.06),e2+.08,-17,.12,-5); d.put(rec("bubbles-pop",-3),z+.03,-11,0,-5)
    # The heart opens like a breath, and the last chord is only bells.
    q=rec("wind1",7,length=1); d.put(env(sweep(q,[(0,900),(.3,6500),(.6,800)],0),[(0,0),(.28,1),(.7,0)]),w,-22,0,-3)
    for i,n in enumerate([67,74,79,83,91]): d.put(glock(n),z+.1+i*.022,-13-i*.8,-.4+i*.2,0); d.put(toy(n),z+.1+i*.022,-19,.2-i*.1,-3)
    # Her voice, over everything; the music steps back for it.
    talk=dict(hello=(c["hello"]-.01,-4.5,-4),gasp=(x0+.012,-6,-3),phew=(c["sigh"],-14,-2),heave=(p-.2,-6,-4),tada=(b+.09,-2.5,-5),giggle=(h+.05,-9,-3)); said={k2:says(k2) for k2 in talk}
    aside(d,[(at,at+len(said[k2])/SR-.08,down) for k2,(at,_,down) in talk.items()])
    for k2,(at,db,_) in talk.items(): d.put(said[k2],at,db,{"giggle":-.05,"phew":-.15}.get(k2,0),-14)
    d.duck([])
    return d,dict(glue=-11,ratio=1.8,warm=.12,air=1.5,lufs=-17.5,tail_cut=(x0-.008,x0+.004,.0),fade_from=6.95)
if __name__=="__main__" and sys.argv[1:]==["voices"]: voices()
