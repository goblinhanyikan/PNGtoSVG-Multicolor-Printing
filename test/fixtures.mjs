import { fromGrid, makeImage, upscaleImage } from './harness.mjs';

const LEGEND = {
  '.': [0, 0, 0, 0],
  R: [220, 40, 40, 255],  // #dc2828
  G: [40, 180, 70, 255],  // #28b446
  B: [40, 90, 220, 255],  // #285adc
  Y: [235, 200, 30, 255]  // #ebc81e
};

export const FIXTURES = {
  solidRectangle: {
    image: fromGrid(Array.from({ length: 6 }, () => 'RRRRRRRRRR'), LEGEND),
    expected: { colors: ['#dc2828'], totalAreaPx: 60, componentsPerColor: [1] }
  },

  // Stem x=1..2, y=1..6; foot x=1..5, y=5..6. Asymmetric in both X and Y.
  asymmetricL: {
    image: fromGrid([
      '........',
      '.RR.....',
      '.RR.....',
      '.RR.....',
      '.RR.....',
      '.RRRRR..',
      '.RRRRR..',
      '........'
    ], LEGEND),
    expected: { colors: ['#dc2828'], totalAreaPx: 18, componentsPerColor: [1] }
  },

  // 10x10 square with centered 4x4 transparent hole.
  rectangleWithHole: {
    image: fromGrid([
      'BBBBBBBBBB',
      'BBBBBBBBBB',
      'BBBBBBBBBB',
      'BBB....BBB',
      'BBB....BBB',
      'BBB....BBB',
      'BBB....BBB',
      'BBBBBBBBBB',
      'BBBBBBBBBB',
      'BBBBBBBBBB'
    ], LEGEND),
    expected: { colors: ['#285adc'], totalAreaPx: 84, holes: 1, componentsPerColor: [1] }
  },

  disconnectedIslands: {
    image: fromGrid([
      '............',
      '.GGG....GGG.',
      '.GGG....GGG.',
      '.GGG....GGG.',
      '............',
      '............'
    ], LEGEND),
    expected: { colors: ['#28b446'], totalAreaPx: 18, componentsPerColor: [2] }
  },

  twoAdjacentColors: {
    image: fromGrid(Array.from({ length: 6 }, () => 'RRRRRBBBBB'), LEGEND),
    expected: {
      colors: ['#dc2828', '#285adc'],
      totalAreaPx: 60,
      areaByColor: { '#dc2828': 30, '#285adc': 30 }
    }
  },

  threeColorJunction: {
    image: fromGrid([
      ...Array.from({ length: 5 }, () => 'RRRRRGGGGG'),
      ...Array.from({ length: 5 }, () => 'BBBBBBBBBB')
    ], LEGEND),
    expected: {
      colors: ['#dc2828', '#28b446', '#285adc'],
      totalAreaPx: 100,
      areaByColor: { '#dc2828': 25, '#28b446': 25, '#285adc': 50 }
    }
  },

  fourColorJunction: {
    image: fromGrid([
      ...Array.from({ length: 5 }, () => 'RRRRRGGGGG'),
      ...Array.from({ length: 5 }, () => 'BBBBBYYYYY')
    ], LEGEND),
    expected: {
      colors: ['#dc2828', '#28b446', '#285adc', '#ebc81e'],
      totalAreaPx: 100,
      areaByColor: { '#dc2828': 25, '#28b446': 25, '#285adc': 25, '#ebc81e': 25 }
    }
  },

  // Two pixels touching only at corner (3, 3): 2 4-connected regions, 0 holes.
  diagonalTouchingPixels: {
    image: fromGrid([
      '......',
      '......',
      '..R...',
      '...R..',
      '......',
      '......'
    ], LEGEND),
    expected: { colors: ['#dc2828'], totalAreaPx: 2, componentsPerColor: [2] }
  },

  onePxHorizontalLine: {
    image: fromGrid([
      '............',
      '............',
      '.RRRRRRRRRR.',
      '............',
      '............'
    ], LEGEND),
    expected: { colors: ['#dc2828'], totalAreaPx: 10, componentsPerColor: [1] }
  },

  onePxVerticalLine: {
    image: fromGrid([
      '.....',
      ...Array.from({ length: 10 }, () => '..R..'),
      '.....'
    ], LEGEND),
    expected: { colors: ['#dc2828'], totalAreaPx: 10, componentsPerColor: [1] }
  },

  thinDiagonal: {
    image: fromGrid([
      '..........',
      '.R........',
      '..R.......',
      '...R......',
      '....R.....',
      '.....R....',
      '......R...',
      '.......R..',
      '........R.',
      '..........'
    ], LEGEND),
    expected: { colors: ['#dc2828'], totalAreaPx: 8, componentsPerColor: [8] }
  },

  // Outer 10x10 square, 6x6 transparent ring, 2x2 inner island.
  nestedTransparentRegions: {
    image: fromGrid([
      '............',
      '.RRRRRRRRRR.',
      '.RRRRRRRRRR.',
      '.RR......RR.',
      '.RR......RR.',
      '.RR..RR..RR.',
      '.RR..RR..RR.',
      '.RR......RR.',
      '.RR......RR.',
      '.RRRRRRRRRR.',
      '.RRRRRRRRRR.',
      '............'
    ], LEGEND),
    expected: { colors: ['#dc2828'], totalAreaPx: 68, holes: 1, componentsPerColor: [2] }
  },

  // Non-zero RGB with alpha=0; must yield 0 layers at any alphaCutoff.
  fullyTransparent: {
    image: (() => {
      const rgba = new Uint8ClampedArray(8 * 8 * 4);
      for (let i = 0; i < 64; i++) rgba.set([123, 45, 67, 0], i * 4);
      return makeImage(8, 8, rgba);
    })(),
    expected: { colors: [], totalAreaPx: 0 }
  },

  // 2-column bands of alpha 0, 64, 128, 255.
  partiallyTransparent: {
    image: fromGrid(Array.from({ length: 4 }, () => '00112233'), {
      '0': [220, 40, 40, 0],
      '1': [220, 40, 40, 64],
      '2': [220, 40, 40, 128],
      '3': [220, 40, 40, 255]
    }),
    expected: { colors: ['#dc2828'], totalAreaPxAt128: 16, totalAreaPxAt0: 24 }
  },

  nonSquareCanvas: {
    image: fromGrid([
      '........................',
      ...Array.from({ length: 6 }, () => '..RRRRRRRRRRRRRRRRRRRR..'),
      '........................'
    ], LEGEND),
    expected: { colors: ['#dc2828'], totalAreaPx: 120, componentsPerColor: [1] }
  },

  // 8x8 staircase sprite upscaled 4x to 32x32 to exercise readPixelBlocks().
  enlargedPixelArt: {
    image: upscaleImage(fromGrid([
      '...RR...',
      '..RRRR..',
      '.RRBBBR.',
      'RRBBBBBR',
      'RRBBBBBR',
      '.RRBBBR.',
      '..RRRR..',
      '...RR...'
    ], LEGEND), 4),
    expected: { colors: ['#dc2828', '#285adc'], nativeW: 8, nativeH: 8, totalAreaPx: 40 * 16 }
  },

  // 6x6 checkerboard: 18 px^2 and 18 corner-touching regions per color.
  smallCheckerboard: {
    image: fromGrid([
      'RBRBRB',
      'BRBRBR',
      'RBRBRB',
      'BRBRBR',
      'RBRBRB',
      'BRBRBR'
    ], LEGEND),
    expected: {
      colors: ['#dc2828', '#285adc'],
      totalAreaPx: 36,
      areaByColor: { '#dc2828': 18, '#285adc': 18 },
      componentsPerColor: [18, 18]
    }
  }
};

export const NON_EMPTY_FIXTURES = Object.entries(FIXTURES)
  .filter(([name]) => name !== 'fullyTransparent')
  .map(([name, fixture]) => ({ name, ...fixture }));
