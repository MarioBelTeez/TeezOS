"""Makes the startup sounds: see README.md. python make.py <animation> [--ship]"""
import hashlib,importlib,json,os,sys
from desk import *
LUFS=-17.5  # unless the recipe asks for less
def main(name,ship):
    desk,how=importlib.import_module(name).mix(); os.makedirs("out",exist_ok=True); wav=f"out/{name}.wav"
    desk.master(wav,how.pop("lufs",LUFS),**how); print(name,loud(wav),flush=True)
    if ship:
        # sounds.test.ts looks for this mark, so a sound cannot fall behind its recipe or its cues.
        parts=[HERE/"desk.py",HERE/f"{name}.py",SCENES/name/"cues.ts"]
        mark=hashlib.sha256("".join(p.read_text(encoding="utf-8") for p in parts).encode()).hexdigest()[:16]
        subprocess.run(["ffmpeg","-v","error","-y","-i",wav,"-c:a","libopus","-b:a","128k","-metadata",f"made_from={mark}",str(SCENES/name/"sound.ogg")],check=True)
main(sys.argv[1],"--ship" in sys.argv)
