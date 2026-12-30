"""Overdrive: ignition, five red lights, three gears flat out, a hairpin on burning tyres, then nothing, then titanium. The engines are real ones, played along the revs."""
from desk import *
from kit import ui
L=9.5
T=lambda s:np.arange(int(s*SR))/SR
hz=lambda n:440*2**((n-69)/12)
def norm(x): return x/max(1e-9,np.abs(x).max())
def both(x): return np.stack([x,x],1)
def noise(length,seed): return np.random.default_rng(seed).normal(size=(int(length*SR),2))
def low(f0,f1,length,t60,drop=.05):
    """A punch: it falls in pitch, then rolls out."""
    t=T(length); f=f1+(f0-f1)*np.exp(-t/drop); x=np.sin(2*np.pi*np.cumsum(f)/SR); return fade(both(np.tanh(1.6*x)*10**(-3*t/t60)*np.minimum(1,t/.002)),.05)
def tape(name,a,b):
    """A stretch of a real engine, loudest sample at 1."""
    x,sr=sf.read(find(name),always_2d=True); x=x[int(a*sr):int(b*sr)]; x=np.repeat(x,2,1) if x.shape[1]==1 else x[:,:2]
    x=resample(x,int(len(x)*SR/sr)) if sr!=SR else x; return x/np.abs(x).max()
def note(x,lo,hi):
    """The strongest low note of an engine along its recording, as a smooth curve in Hz."""
    m=x.mean(1); n=8192; h=1024; w=np.hanning(n); m=np.pad(m,(n//2,n)); f=np.fft.rfftfreq(n*2,1/SR); k=(f>=lo)&(f<=hi); at=np.arange(0,len(x),h)
    v=np.array([np.abs(np.fft.rfft(m[i:i+n]*w,n*2))[k] for i in at]); q=f[k][v.argmax(1)]; fit=np.polyfit(at/SR,q,3 if len(x)>SR else 1,w=v.max(1)); return np.clip(np.polyval(fit,np.arange(len(x))/SR),lo,hi)
def driven(x,line,pts,length,start=0.0):
    """Plays an engine so that its note follows pts, [(second, Hz)]: the recording runs faster or slower, nothing is calculated."""
    n=int(length*SR); want=np.interp(np.arange(n)/SR,*zip(*pts)); pos=np.zeros(n); q=start*SR; end=len(x)-2; way=1
    for i in range(0,n,48):
        v=want[i]/line[int(min(max(q,0),end))]; j=min(48,n-i); pos[i:i+j]=q+way*v*np.arange(j); q+=way*v*j
        if q>end-SR*.03: q=end-SR*.03; way=-1
        elif q<0: q=0; way=1
    k=np.arange(len(x)); return np.stack([np.interp(pos,k,x[:,z]) for z in (0,1)],1)
def loud_evenly(x,much=.6):
    """Takes out the swell the recording had, so that the throttle here decides."""
    from scipy.ndimage import uniform_filter1d
    e=np.sqrt(uniform_filter1d((x**2).mean(1),int(.12*SR)))+1e-3; return norm(x/e[:,None]**much)
def body(x,c):
    return fx(x,hp(32),bell(75,4,.8),bell(180,2.5,.8),drive(7),bell(850,4,.7),bell(2400,6,.6),lp(9000))
def beep(semi,length):
    """The pip of a real time signal, tuned, and held for as long as needed by repeating whole waves of it."""
    x=tape("1629.wav",0,.11); x=resample(x,int(len(x)*2**(-semi/12))); a=int(.03*SR); m=x[:,0]; k=np.arange(int(.018*SR),int(.034*SR)); w=int(.012*SR)
    k=k[np.argmax([np.dot(m[a:a+w],m[a+j:a+j+w]) for j in k])]; y=np.concatenate([x[:a]]+[x[a:a+k]]*int(length*SR/k+1))[:int(length*SR)]; return fade(y,.012)
def titanium(n,length,t60):
    """A struck bar of metal: its overtones are not in tune, its note is."""
    t=T(length); f=hz(n); x=sum(a*np.sin(2*np.pi*f*q*t+q)*10**(-3*t/(t60*d)) for q,a,d in [(1,1,1),(1.003,.7,1),(2.76,.4,.5),(5.4,.22,.28),(8.93,.12,.16)] if f*q<14000); return fade(norm(np.stack([x,np.roll(x,25)],1))*np.minimum(1,t/.002)[:,None],.05)
def mix():
    c=cues("overdrive"); on,mac,grid,lights,go,gears,track,bar0,bar1,stem0,stem1,quiet,hit,click=(c[k] for k in ("ignition","macros","grid","lights","launch","gears","track","barFrom","barTo","stemFrom","stemTo","silence","impact","click")); r=np.random.default_rng(6)
    d=Desk(L,"Large Wide Echo Hall",wet=.3,room_hp=180,room_lp=7000,pre=.015)
    # Ignition: the switch, the fuel pump, the turbine; each close view has its own sound.
    d.put(ui("mechanical","press",duration=.16,echo=0),on,-4,0,-12); d.put(rec("mechanical_clicks-05",-3),on+.012,-6,0,-10); d.put(low(90,45,.5,.5),on+.01,-14,0,None)
    # An AC Cobra 427 cranks and fires; it catches as the start lights come into view.
    x=tape("0534.wav",.30,2.6); d.put(env(body(x,c),[(0,0),(.02,.9),(.7,1),(1.05,.8),(1.7,.3),(2.2,0)]),grid-.92,-6.5,0,-9,bed=True)
    d.put(env(fx(noise(.3,2),hp(1500),lp(8000)),[(0,0),(.12,.25),(.3,0)]),mac[0],-17,.3,-6)
    x=norm(sweep(noise(.6,4),[(0,300),(.45,2400),(.6,1200)],0)); d.put(env(x,[(0,0),(.4,1),(.6,0)]),mac[1]-.02,-16,.1,-6)
    d.put(rec("#7.wav",2),mac[2],-12,-.25,-8); d.put(ui("mechanical","lock",duration=.2,echo=0),mac[2],-12,.2,-10)
    for k in range(5): d.put(decay(rec("mechanical_clicks-05",4+k*.4),.05),mac[2]+.03+k*.026,-20,-.2+k*.1,-12)
    x=rec("rocket_engine",-4,length=.6); d.put(env(x,[(0,0),(.03,1),(.25,.5),(.6,0)]),mac[3],-10,0,-8)
    # On the line: the Cobra again, blipped at every light, then held against the brake.
    cobra=tape("0534.wav",9.2,11.4); cl=note(cobra,38,90); mm=tape("0675.wav",36.8,40.4); ml=note(mm,55,95); aston=tape("0600.wav",.6,2.75); al=note(aston,105,260)
    q=[(0,40)]
    for i,l in enumerate(lights): q+=[(l-grid,42+i*4),(l-grid+.07,60+i*5),(l-grid+.13,50+i*5)]
    q+=[(go-.28-grid,80),(go-.22-grid,73),(go-.16-grid,83),(go-.10-grid,75),(go-grid,88)]; n=go-grid
    v=[(0,0),(.12,.5)]+[z for i,l in enumerate(lights) for z in ((l-grid,.45+i*.07),(l-grid+.05,.8+i*.05),(l-grid+.13,.5+i*.07))]+[(n-.2,1),(n-.01,1),(n,0)]
    d.put(env(body(loud_evenly(driven(cobra,cl,q,n,.2)),c),v),grid,-9,-.15,-9,bed=True); d.put(env(body(loud_evenly(driven(mm,ml,[(a,b*1.25) for a,b in q],n,.4)),c),v),grid,-11,.15,-9,bed=True)
    # Away: an Aston Martin at full load, the Cobra's bass and a broken exhaust under it. All follow one line
    # of revs. At a change it slides down, and the next recording is blended in along the same line.
    from scipy.ndimage import gaussian_filter1d
    brake=bar1; slide=.17; tops=(212,232,300); feet=(112,150,170); line=[(0,feet[0]),(.10,feet[0]+92),(.17,feet[0]+70),(.24,feet[0]+84),(.42,feet[0]+56),(gears[0]-go,tops[0])]
    for i,g in enumerate(gears): u=g-go; z=(gears[1] if i==0 else brake)-go; line+=[(u+slide,feet[i+1]),(u+slide+(z-u-slide)*.45,feet[i+1]+(tops[i+1]-feet[i+1])*.6),(z,tops[i+1])]
    grid_t=np.arange(int((brake-go)*SR))/SR; curve=gaussian_filter1d(np.interp(grid_t,*zip(*line)),int(.022*SR))
    edges=[0,*(g-go for g in gears),brake-go]
    for i in range(3):
        a0=edges[i]; b0=min(edges[i+1]+(slide+.05 if i<2 else 0),brake-go); n=b0-a0; way=[(k/200*n,curve[min(int((a0+k/200*n)*SR),len(curve)-1)]) for k in range(201)]
        t=T(n); up=np.sin(np.clip((t-(.03 if i else 0))/(slide if i else .014),0,1)*np.pi/2); down=np.cos(np.clip((t-(edges[i+1]-a0))/(slide+.05),0,1)*np.pi/2) if i<2 else np.clip((n-t)/.004,0,1)
        # The foot comes off for a moment and goes down again: a dip, never a hole.
        lift=np.ones(len(t))
        for g in gears: w=t+a0-(g-go); lift*=1-.5*np.exp(-((w-.085)/.055)**2)+.12*np.exp(-((w-.27)/.08)**2)
        e=(up*down*lift)[:,None]; m=lambda x:x[:len(e)]*e[:len(x)]
        d.put(m(body(loud_evenly(driven(aston,al,way,n,(.1,.45,.25)[i])),c)),go+a0,-6,(-.08,.08,0)[i],-8,bed=True)
        d.put(m(body(loud_evenly(driven(mm,ml,[(x,y*.5) for x,y in way],n,(.2,1.6,.9)[i])),c)),go+a0,-7,(.15,-.15,0)[i],-10,bed=True)
        d.put(m(fx(loud_evenly(driven(cobra,cl,[(x,y*.36) for x,y in way],n,(.3,.8,.1)[i])),lp(1200),drive(9))),go+a0,-9,0,-12,bed=True)
    for g in gears:
        for k in range(2): d.put(decay(tape("0534.wav",1.18+k*.05,1.5),.12),g+.05+k*.045,-16-k*2,(-.3,.3)[k],-6)
    # Five lights: a heavy relay each.
    for i,l in enumerate(lights): d.put(ui("mechanical","toggle-on",duration=.18,echo=0),l,-10,(-.5,-.25,0,.25,.5)[i],-9); d.put(low(120,55,.25,.22),l,-15,0,None); d.put(decay(rec("#7.wav",-8+i),.2),l,-22,(-.5,-.25,0,.25,.5)[i],-6)
    # The start signal: one low pip for each red light, a longer and higher one for green, as over a circuit's loudspeakers.
    for i,l in enumerate(lights): d.put(fx(beep(-7,.13),hp(300),drive(3),lp(4200)),l,-9,(-.3,-.15,0,.15,.3)[i],-9)
    d.put(env(fx(beep(0,.62),hp(300),drive(3),lp(4800)),[(0,1),(.42,.9),(.62,0)]),go,-9.5,0,-8)
    # Green. The clutch bites, the rear tyres spin and scream, the exhaust cracks, and the car digs in.
    x=tape("2371.wav",4.42,5.9); x=resample(x,int(len(x)*2**(5/12))); m=.95; x=fx(x[:int(m*SR)],hp(180),bell(900,-2,.8),lp(3200)); d.put(turned(env(x,[(0,0),(.02,1),(.30,.85),(.6,.35),(m,0)]),[(0,-.15),(m,.15)]),go+.01,-6.5,0,-9)
    x=norm(fx(noise(1.0,31),hp(160),lp(1300))); d.put(env(x,[(0,0),(.04,1),(.35,.6),(1.0,0)]),go,-15,0,-8)
    d.put(low(78,34,1.3,1.1,.09),go+.03,-6,0,None); x=rec("rocket_engine",-5,length=1.0); d.put(env(x,[(0,0),(.03,1),(.4,.5),(1.0,0)]),go,-9,0,-8)
    for k,(at,g) in enumerate(((.0,-7),(.07,-11),(.16,-9),(.25,-13))): d.put(decay(tape("0534.wav",1.18+k*.04,1.6),.16),go+at,g,(-.35,.35,-.2,.25)[k],-7)
    d.put(low(130,41,1.0,.8),go,-8,0,None); d.put(blast(-2,.5,5000,260),go,-13,0,-8); d.put(env(norm(sweep(noise(.8,9),[(0,3800),(.8,400)],0)),[(0,0),(.02,1),(.8,0)]),go,-23,0,-4)
    for i,at in enumerate(gears):
        # The lever, a breath of the turbo, and the weight of the next gear leaning in.
        d.put(ui("mechanical","snap",duration=.14,echo=0),at+.03,-13,0,-9); d.put(decay(rec("#7.wav",-6+i),.16),at+.035,-20,(-.2,.2)[i],-7)
        x=norm(sweep(noise(.5,20+i),[(0,3200),(.45,500)],0)); d.put(turned(env(x,[(0,0),(.05,1),(.5,0)]),[(0,(-.6,.6)[i]),(.5,0)]),at+.02,-20,0,-5)
        t=T(.7); x=np.sin(2*np.pi*np.cumsum(46+14*np.exp(-t/.12))/SR)*np.minimum(1,t/.07)*10**(-3*np.maximum(0,t-.07)/.6); d.put(fade(both(x)),at+.13,-9,0,None)
    # What stands beside the track rushes past, faster and faster.
    at=go+.12; gap=.2
    k=0
    while at<track-.1:
        x=norm(sweep(noise(.24,40+k),[(0,400),(.09,2100),(.24,250)],0)); d.put(turned(env(x,[(0,0),(.09,1),(.24,0)]),[(0,(-.2,.2)[k%2]),(.12,(-1,1)[k%2]),(.24,(-1,1)[k%2])]),at-.09,-25,0,-8); at+=gap; gap=max(.08,gap*.93); k+=1
    # From above: the car bursts in along the crossbar, still in the same pull.
    d.put(low(105,38,.9,.7),track,-9,0,None); x=norm(sweep(noise(.7,60),[(0,700),(.24,3000),(.7,300)],0)); d.put(turned(env(x,[(0,0),(.24,1),(.7,0)]),[(0,-1),(.5,.8)]),track,-15,0,-6)
    # Off the throttle, two gears down, then flat out down the stem and away: the note sinks as it leaves.
    n=quiet-.02-bar1; a=stem0-.12-bar1; z=stem1-bar1
    way=[(0,300),(.10,196),(.15,238),(.25,150),(.30,184),(.40,136),(a,142),(a+.10,176),(z,300),(z+.10,262),(n,214)]
    k=np.arange(int(n*SR))/SR; curve=gaussian_filter1d(np.interp(k,*zip(*way)),int(.018*SR)); way=[(k[i],curve[i]) for i in range(0,len(k),240)]
    v=[(0,0),(.03,.7),(.12,.42),(.16,.75),(.26,.40),(.31,.70),(.42,.42),(a,.62),(a+.12,1.05),(z,1.1),(z+.10,.6),(n-.06,.12),(n,0)]; side=[(0,.55),(.3,.6),(a,0),(n,0)]
    for x,ln,q,db,st in ((aston,al,1,-6,.35),(mm,ml,.5,-7,1.1),(cobra,cl,.36,-8,.5)):
        y=loud_evenly(driven(x,ln,[(i,j*q) for i,j in way],n,st)); y=body(y,c) if q>.4 else fx(y,lp(1200),drive(9)); d.put(turned(env(y,v),side),bar1-.03,db,0,-8,bed=True)
    # Real tyres, tuned down: they give way at the end of the bar and bite again on the stem.
    n=stem0+.24-bar1
    for name,semi,db,st,seed in (("2369.wav",-5,-2.5,.12,1),("2368.wav",-8,-5,.2,2)):
        x=tape(name,st,st+1.1); x=resample(x,int(len(x)*2**(-semi/12))); x=fx(x[:int(n*SR)],hp(220),bell(1100,-2,.8),lp(3600)); m=len(x)/SR
        d.put(turned(env(x,[(0,0),(.05,.9),(m*.45,1),(m*.75,.7),(m,0)]),[(0,.5),(.35,.65),(m,0)]),bar1-.04,db,0,-9)
    x=norm(fx(noise(n+.3,61),hp(250),lp(1500))); d.put(env(x,[(0,0),(.2,1),(n-.1,.8),(n+.3,0)]),bar1-.02,-21,.2,-8)
    # The floor scrapes along the bar and down the stem; the embers crackle behind it.
    for at,m,p0,p1 in ((bar0-.04,.3,-.7,.6),(stem0-.02,.42,0,0)):
        x=norm(fx(noise(m,int(at*100)),hp(900),lp(5200)))*(.4+.6*np.abs(np.sin(2*np.pi*43*T(m)))[:,None]); d.put(turned(env(x,[(0,0),(.03,1),(m*.7,.6),(m,0)]),[(0,p0),(m,p1)]),at,-20,0,-8)
    for k in range(16):
        at=bar0+.12+(quiet-bar0-.2)*k/16; d.put(decay(rec("clink3",r.uniform(-14,-8),length=.1),.03),at,r.uniform(-31,-25),r.uniform(-.5,.5),-8)
    d.put(low(92,40,.7,.55),stem0,-9,0,None)
    # The rest of the logo lights up: a breath that climbs, and a relay for every other pixel.
    t0,t1=c["traceFrom"],c["traceTo"]; x=norm(sweep(noise(t1-t0+.08,63),[(0,250),(t1-t0,2200)],0)); d.put(env(x,[(0,0),(t1-t0,1),(t1-t0+.05,0)]),t0,-17,0,-6)
    for k in range(4): d.put(ui("mechanical","press",duration=.1,echo=0),t1-.12+k*.04,-17,.3+k*.1,-9)
    d.duck([(go,-5)],.12)
    d.cut(quiet,hit-.004,.012,.004)
    # Titanium. One blow, then metal cooling.
    d.put(low(95,36,2.2,1.9,.07),hit,2,0,None); d.put(blast(-6,1.1,5200,200),hit,-1.5,0,-7); d.put(rec("#7.wav",-12),hit,-7,0,-6)
    for n0,p in ((31,0),(43,-.2),(50,.2),(52,-.4),(59,.4)): d.put(titanium(n0,2.8,2.4),hit,-12 if n0>31 else -9,p,-4)
    x=norm(sweep(noise(1.7,70),[(0,4500),(1.5,1200)],0)); d.put(wide(env(fx(x,hp(500)),[(0,0),(.05,1),(.5,.35),(1.7,0)]),1.4),hit+.02,-25,0,-6)
    at=hit+.3
    for k in range(9): d.put(decay(rec("clink3",r.uniform(-4,4),length=.12),.05),at,-25-k*.7,r.uniform(-.8,.8),-6); at+=.07*(1.28**k)*r.uniform(.7,1.2)
    # A deep, held idle, and the last click.
    x=tape("0534.wav",14,15.6); x=resample(x,int(len(x)*1.18)); d.put(env(fx(x,lp(900),bell(60,4,.8)),[(0,0),(.3,1),(click-hit-.12,.9),(click-hit+.1,0)]),hit+.12,-7,0,-8)
    s0,s1=c["sweepFrom"],c["sweepTo"]; x=norm(sweep(noise(s1-s0+.1,80),[(0,1500),(.35,4500),(.6,2000)],0)); d.put(turned(env(fx(x,hp(1000)),[(0,0),(.3,1),(s1-s0,0)]),[(0,-.9),(s1-s0,.9)]),s0,-31,0,-2)
    d.put(ui("mechanical","lock",duration=.24,echo=0),click,-5,0,-6); d.put(rec("mechanical_clicks-05",-6),click,-8,0,-6); d.put(titanium(67,1.6,1.3),click,-18,0,0)
    return d,dict(glue=-9,ratio=1.6,warm=.25,air=0,lufs=-16.5,fade_from=8.25)
