// Fetches her motion clips from the projects that publish them.
import { createHash } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const DIR = new URL('../src/public/avatar/', import.meta.url);
const AVATAR = 'https://raw.githubusercontent.com/ARPAHLS/avatar/1fcc584a0bead960842fbc091c7250218eef03e0/avatar/src/assets/avatars/VRMA/';
const AIRI = 'https://raw.githubusercontent.com/moeru-ai/airi/6d53fdae61fbb34108ba4b3a42d97c8b6109ce11/packages/stage-ui-three/src/assets/vrm/animations/';

const CLIPS = [
  [AVATAR, 'VRMA_01.vrma', 'f45abc44800c647fa106537a2e31a84cb83b74cf3dd8a0ee71c6915f1555ac57'],
  [AVATAR, 'VRMA_02.vrma', '6322bbe2df7716529dd53e2a61816e67b946416d3761c672b8d50ee2829825bb'],
  [AVATAR, 'VRMA_03.vrma', '6f66b6b5c0214a7b825498050380ea43a3f782b5ea24ce46f7096acf15866d75'],
  [AVATAR, 'VRMA_05.vrma', 'cc508712ca4db8833ffe982d2eecd427e9374a04c005db2a7a45775f0ca45586'],
  [AVATAR, 'VRMA_06.vrma', 'a2c86633690e911cf935c5b8cae6553aea0445567f88c2861f7597fc1bf08af1'],
  [AIRI, 'idle_loop.vrma', 'ace95ba6dcc0bdf2ed1081c002332b4184441117c8d543b6f642b3d2c5cf99be'],
];

for (const [root, name, sha256] of CLIPS) {
  const file = new URL(name, DIR);
  if (existsSync(file)) continue;
  const response = await fetch(root + name);
  if (!response.ok) throw new Error(`Could not fetch ${name} (${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error(`${name} is not the expected file`);
  writeFileSync(file, bytes);
  console.log(`Fetched ${name}`);
}
