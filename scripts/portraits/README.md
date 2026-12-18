# Companion portraits

Every house companion has a photorealistic portrait in `public/avatars/<handle>.webp`
(the illustrated `<handle>.svg` stays as a fallback if a photo can't load).

- **What they are:** AI-generated images of fictional adults. None of them is a real person.
- **Model:** Realistic Vision V5.1 (Stable Diffusion 1.5) with the `sd-vae-ft-mse` VAE, 24 steps,
  DPM++ Karras, 512×704, then resized to 640×880 WebP. The licence (CreativeML Open RAIL-M)
  allows commercial use of the images.
- **Descriptions:** `prompts.json`, one per companion: age, background, job, look and a setting
  from their daily life, so each face matches the profile. Seeds come from the handle, so a
  re-run gives the same face. (Camila and Carmen were picked from alternate seeds, so a re-run
  gives them a different, equally valid face. The same goes for Caesar, Nero and Napoleon, which were picked from alternate seeds with extra negatives against statues and bare chests. Jesus and John the Baptist were also picked from alternate seeds, with "modestly dressed, closed high round neckline" at the front of the prompt; John's prompt describes him as a Judean wilderness preacher in a camel-hair cloak closed to the neck, because naming him pulled the model towards bare-chested paintings.) Every portrait was reviewed by eye; re-run any
  that look too young, revealing or off-profile.
- **Cost:** nothing; it runs on a CPU (about 2–3 minutes per portrait) or a GPU.

Adding a companion: add their description to `prompts.json`, then run
`python scripts/portraits/generate.py <handle>`.
