// The pictures the micro:bits show, drawn as small SVGs so the app can use them as a legend.
// Keep these the same as the images in microbit/player/main.ts.
const PICTURES = {
  S: '..... ..... ..#.. ..... .....',
  E: '..... .#.#. ..... .###. .....',
  I: '..... .#.#. ..... .###. #...#',
  R: '..... ....# ...#. #.#.. .#...',
  V: '##### #...# #...# .#.#. ..#..',
  mask: '..... ##### .###. .###. .....',
};

export function ledPicture(name) {
  const dots = PICTURES[name].split(' ').flatMap((row, y) => [...row].map((c, x) =>
    `<rect x="${x * 10 + 2.5}" y="${y * 10 + 1}" width="5" height="8" rx="1.5" class="${c === '#' ? 'lit' : 'unlit'}"/>`));
  return `<svg class="leds" viewBox="0 0 50 50" aria-hidden="true">${dots.join('')}</svg>`;
}
