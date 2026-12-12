import { createRequire } from 'node:module';
const sharp = createRequire(import.meta.url)('sharp');
const svg = (rx, k) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><rect width="512" height="512" rx="${rx}" fill="#15171a"/><path transform="translate(256 256) scale(${k}) translate(-256 -256)" d="M132 352V160l124 130 124-130v192" fill="none" stroke="#d8a64a" stroke-width="44"/></svg>`);
await sharp(svg(112, 1)).resize(192).png().toFile('public/icon-192.png');
await sharp(svg(112, 1)).png().toFile('public/icon-512.png');
await sharp(svg(0, 0.82)).png().toFile('public/icon-maskable.png');
