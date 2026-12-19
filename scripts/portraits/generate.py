"""Generate the companion portraits (public/avatars/<handle>.webp) on a CPU or GPU.

    python3 -m venv .venv && .venv/bin/pip install torch diffusers transformers accelerate pillow
    .venv/bin/python scripts/portraits/generate.py            # only missing portraits
    .venv/bin/python scripts/portraits/generate.py maya finn  # (re)generate specific ones

About 2–3 minutes per portrait on a 4-core CPU, a few seconds on a GPU.
"""
import json, os, sys, zlib
import torch
from diffusers import AutoencoderKL, DPMSolverMultistepScheduler, StableDiffusionPipeline
from PIL import Image, ImageFilter

HERE = os.path.dirname(__file__)
OUT = os.path.join(HERE, '..', '..', 'public', 'avatars')
PROMPTS = json.load(open(os.path.join(HERE, 'prompts.json')))
STYLE = 'color RAW photo, head and shoulders portrait, looking at camera, natural skin texture, 85mm, film grain'
NEGATIVE = ('black and white, monochrome, grayscale, deformed iris, deformed pupils, semi-realistic, cgi, 3d, render, sketch, cartoon, '
            'drawing, anime, painting, doll, plastic skin, airbrushed, text, watermark, logo, worst quality, low quality, jpeg artifacts, '
            'blurry, out of focus face, bad anatomy, extra fingers, cross-eyed, nude, nsfw, shirtless, cleavage, bikini, swimsuit, bra, crop top, lingerie, bare midriff, deep neckline, low cut, unbuttoned shirt, revealing, child, teen')

# Characters in historical dress get extra negatives (robes and armour tend to slip off, and
# classical subjects drift into statues). Kept separate so older portraits re-render unchanged.
STRICT = {'cleopatra', 'caesar', 'antony', 'nero', 'alexander', 'adam', 'eve', 'seneca', 'epictetus', 'socrates',
          'plato', 'jesus', 'peter', 'paul', 'john_baptist', 'valentina', 'jasmine', 'ruby', 'dante', 'jaxon', 'andre'}
STRICT_NEGATIVE = ', statue, sculpture, marble bust, stone face, bare chest, exposed chest, chest hair, open robe, bare shoulders, halo, glowing'

def main():
    only = sys.argv[1:]
    todo = [h for h in PROMPTS if (h in only) if only] if only else [h for h in PROMPTS if not os.path.exists(f'{OUT}/{h}.webp')]
    if not todo:
        return print('All portraits exist.')
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    dtype = torch.float16 if device == 'cuda' else torch.float32
    vae = AutoencoderKL.from_pretrained('stabilityai/sd-vae-ft-mse', torch_dtype=dtype)
    pipe = StableDiffusionPipeline.from_pretrained('SG161222/Realistic_Vision_V5.1_noVAE', vae=vae, torch_dtype=dtype,
                                                   safety_checker=None, requires_safety_checker=False).to(device)
    pipe.scheduler = DPMSolverMultistepScheduler.from_config(pipe.scheduler.config, use_karras_sigmas=True, algorithm_type='dpmsolver++')
    for h in todo:
        g = torch.Generator('cpu').manual_seed(zlib.crc32(h.encode()) % 100000)
        img = pipe(f'{PROMPTS[h]}, {STYLE}', negative_prompt=NEGATIVE + (STRICT_NEGATIVE if h in STRICT else ''), width=512, height=704,
                   num_inference_steps=24, guidance_scale=5.0, generator=g).images[0]
        save_webp(img, f'{OUT}/{h}.webp')
        print('ok', h, flush=True)

def save_webp(img, path):
    """640x880, gently sharpened, ~50 KB."""
    img = img.convert('RGB').resize((640, 880), Image.LANCZOS).filter(ImageFilter.UnsharpMask(radius=1.2, percent=45, threshold=2))
    img.save(path, 'WEBP', quality=80, method=6)

if __name__ == '__main__':
    main()
