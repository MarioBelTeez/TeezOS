"""TeezOS's own interface sounds (uisfx) as an instrument, so a startup sound belongs to the same family."""
import json
from desk import *
def ui(pack,cue,notes=None,**patch):
    """One cue. `notes` are (midi, start, length[, gain[, midi it glides to]]) and replace the cue's own; `patch` changes its recipe."""
    hz=lambda n:440*2**((n-69)/12)
    if notes: patch["notes"]=[dict(at=n[1],semitone=0,length=n[2],gain=n[3] if len(n)>3 else 1,frequency=hz(n[0]),endFrequency=hz(n[4] if len(n)>4 else n[0])) for n in notes]
    a=[pack,cue,json.dumps(patch,sort_keys=True)]; f="uisfx/"+hashlib.sha256("|".join(a).encode()).hexdigest()[:12]+".f32"
    if not os.path.exists(f): subprocess.run(["node",str(HERE/"uisfx.mjs"),f,*a],check=True)
    x=np.fromfile(f,np.float32).reshape(-1,2).astype(np.float64); return fade(x/max(1e-9,np.abs(x).max()),.02)
