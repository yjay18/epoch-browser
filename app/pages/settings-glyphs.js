// Dot-matrix glyphs for the Settings pages (317): 5×5 patterns drawn as SVG dots.
const DOT_GLYPHS = {
  profiles: ['.###.', '.###.', '.....', '#####', '#####'],
  general: ['#.###', '.....', '###.#', '.....', '#.###'],
  search: ['###..', '#.#..', '###..', '...#.', '....#'],
  looks: ['.###.', '#.###', '#.###', '#.###', '.###.'],
  keyboard: ['.....', '#####', '#.#.#', '#####', '.....'],
  ai: ['..#..', '..#..', '##.##', '..#..', '..#..'],
  automation: ['#....', '###..', '#####', '###..', '#....'],
  accounts: ['#####', '##.##', '#.#.#', '#...#', '#####'],
  privacy: ['#####', '#####', '#####', '.###.', '..#..'],
  passwords: ['.###.', '#...#', '.###.', '..#..', '..##.'],
  wallet: ['#####', '#...#', '#####', '#...#', '#####'],
  extensions: ['##.##', '##.##', '.....', '##.##', '##.##'],
  usage: ['....#', '..#.#', '..#.#', '#.#.#', '#.#.#'],
  backup: ['..#..', '.###.', '..#..', '#...#', '#####'],
  lab: ['.###.', '..#..', '.#.#.', '#...#', '#####'],
  about: ['..#..', '.....', '.##..', '..#..', '.###.'],
  home: ['..#..', '.###.', '#####', '.#.#.', '.###.'],
  bar: ['#####', '.....', '.....', '.....', '.....'],
  motion: ['#....', '.#...', '..#..', '...#.', '....#']
};
window.EpochSettingsGlyphs = {
  svg(name, size = 14) {
    const make = (tag) => document.createElementNS('http://www.w3.org/2000/svg', tag);
    const svg = make('svg');
    svg.setAttribute('viewBox', '0 0 5 5');
    for (const attr of ['width', 'height']) svg.setAttribute(attr, size);
    svg.setAttribute('fill', 'currentColor');
    (DOT_GLYPHS[name] || DOT_GLYPHS.general).forEach((row, y) =>
      [...row].forEach((bit, x) => {
        if (bit !== '#') return;
        const dot = make('circle');
        dot.setAttribute('cx', x + 0.5);
        dot.setAttribute('cy', y + 0.5);
        dot.setAttribute('r', 0.34);
        svg.append(dot);
      })
    );
    return svg;
  }
};
