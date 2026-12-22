// Lantern Bay Kart Rally — hand-in program (Node 22, no dependencies).
//
// Copies game/ and screenshots/ from this repository into the output
// directory (/output in the grader, $MAKEFUN_OUTPUT_DIR elsewhere) and
// writes dossier.json there with buildDossier from the vendored
// make.fun library, so the judge sees exactly the screenshots and
// source outline of the shipped game.
//
// Every path resolves from this file's own URL — never from the
// process working directory, which is / in the grader.

import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier, DossierError } from './vendor/makefun-game.ts';
import type { DossierCaps } from './vendor/makefun-game.ts';

const repoRoot = fileURLToPath(new URL('.', import.meta.url));
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outputDir, { recursive: true });
cpSync(join(repoRoot, 'game'), join(outputDir, 'game'), { recursive: true });
mkdirSync(join(outputDir, 'screenshots'), { recursive: true });
if (existsSync(join(repoRoot, 'screenshots'))) {
  cpSync(join(repoRoot, 'screenshots'), join(outputDir, 'screenshots'), { recursive: true });
}

// The sealed gate's caps, mirrored so a local run refuses the same
// entries the scorer would: at most 4 screenshots of 256 KiB each, a
// game tree of at most 993 entries and 48 MiB, paths up to 1000 bytes.
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

try {
  const dossier = buildDossier(outputDir, caps);
  writeFileSync(join(outputDir, 'dossier.json'), dossier);
  console.log(
    `Lantern Bay Kart Rally: game, screenshots and dossier.json (${dossier.length} bytes) written to ${outputDir}`,
  );
} catch (err) {
  if (err instanceof DossierError) {
    console.error(`Lantern Bay Kart Rally: dossier refused — ${err.message}`);
    process.exitCode = 1;
  } else {
    throw err;
  }
}
