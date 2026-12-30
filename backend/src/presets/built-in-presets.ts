import { AspectRatio, VideoFormat } from '../common/enums';
import { StylePreset } from './style-preset.entity';

/**
 * Presets every installation gets, even one set up before they existed (PresetsService adds
 * the missing ones on start). The seed adds these too. Edit the look under Admin -> Presets.
 */
/**
 * Kept short on purpose: the free image model (Pollinations' keyless endpoint runs Stable
 * Diffusion 1.5) reads only about 75 tokens of the prompt, and the style comes first, so a long
 * style pushes the scene out. Painterly, not flat cel: tested December 2026.
 */
export const STORYBOOK_IMAGE_STYLE = 'Studio Ghibli anime film still, hand-painted background art, soft natural colours';

/** One look per preset, so the formats don't all come out as the same painting (tested December 2026). */
/**
 * The picture model draws the stick figures itself: FLUX.2 klein (Cloudflare) draws them well, so
 * the engine no longer paints its own on top (that gave two figures per picture, December 2026).
 */
export const STICKMAN_IMAGE_STYLE =
  'funny 2D stick figure cartoon, round white heads with simple dot eyes, thin single black line bodies arms and legs, thick black marker lines, flat bright colours, clean simple background';
/** The look used while the engine drew the stickmen on top: only the place. */
const STICKMAN_PLACE_ONLY_STYLE = 'flat 2D cartoon background art, bright colourful scenery, simple clean shapes';
export const BOOK_REVIEW_IMAGE_STYLE = 'realistic cinematic photograph, natural light, shallow depth of field, 35mm film';
export const BOOK_REVIEW_DESCRIPTION = "A book's big ideas, shown as realistic scenes drawn from its lines.";
export const STORY_TIME_IMAGE_STYLE = 'cinematic digital painting, dramatic lighting, rich colour, concept art';
const STORYBOOK_DESCRIPTION =
  'Animated storybook look: hand-painted backgrounds, soft natural colour, expressive characters, detailed scenery.';

/** Built-in presets that were renamed. On start a stored preset under an old name takes the new one. */
export const PREVIOUS_PRESET_NAMES: Record<string, string[]> = {
  Storybook: ['Storybook (Ghibli style)'],
};

/**
 * Earlier built-in looks. A stored preset that still has one of these (nobody edited it) is moved
 * to the current look on start; a look someone changed under Admin -> Presets is left alone.
 */
export const PREVIOUS_BUILT_IN_LOOKS: Record<string, { imageStyle: string[]; description: string[] }> = {
  Storybook: {
    imageStyle: [
      "Studio Ghibli style 2D cel animation still, flat colours with clean black outlines, children's picture-book look",
      'hand-painted storybook illustration, soft gouache, Ghibli-inspired',
    ],
    description: [
      'Hand-drawn animated storybook look: clean ink outlines, soft flat colours, simple round-faced characters, detailed scenery.',
      'Hand-painted animated storybook look: soft gouache textures, warm natural colour, expressive characters, detailed scenery.',
      'Ghibli-inspired animated storybook look: hand-painted backgrounds, soft natural colour, expressive characters, detailed scenery.',
    ],
  },
  'Stickman Stories': {
    imageStyle: [
      'simple black stick figures on a plain off-white background, thick marker lines, one flat colour accent',
      '2D stickman cartoon, black stick figure with a white circle head and line arms, flat colourful cartoon background',
      STICKMAN_PLACE_ONLY_STYLE,
    ],
    description: [],
  },
  'Stickman Shorts': {
    imageStyle: [
      'simple black stick figures on a plain off-white background, thick marker lines, one flat colour accent',
      '2D stickman cartoon, black stick figure with a white circle head and line arms, flat colourful cartoon background',
      STICKMAN_PLACE_ONLY_STYLE,
    ],
    description: [],
  },
  'Book Review': {
    imageStyle: ['warm gouache illustration, soft paper texture, muted greens and ochre'],
    description: ["A book's big ideas, told through small illustrated stories."],
  },
  'Story Time': {
    imageStyle: ['cinematic digital painting, painterly brushwork, moody dramatic lighting, rich saturated colour'],
    description: [],
  },
};

/** The current look of each sample preset the seed adds; PresetsService moves unedited ones to it. */
export const CURRENT_SEED_LOOKS: Record<string, { imageStyle: string; description?: string }> = {
  'Stickman Stories': { imageStyle: STICKMAN_IMAGE_STYLE },
  'Stickman Shorts': { imageStyle: STICKMAN_IMAGE_STYLE },
  'Book Review': { imageStyle: BOOK_REVIEW_IMAGE_STYLE, description: BOOK_REVIEW_DESCRIPTION },
  'Story Time': { imageStyle: STORY_TIME_IMAGE_STYLE },
};

export const BUILT_IN_PRESETS: Partial<StylePreset>[] = [
  {
    name: 'Storybook',
    format: VideoFormat.STORY,
    aspect: AspectRatio.LANDSCAPE,
    brandId: 'storybook',
    description: STORYBOOK_DESCRIPTION,
    voiceId: 'bf_emma',
    imageStyle: STORYBOOK_IMAGE_STYLE,
    defaultMinutes: 8,
  },
];
