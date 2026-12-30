import type { MorphScene, MorphStat } from '../components/MorphCard';

export interface FormatCard {
  /** The format a new video starts with when the visitor picks this card. */
  format: 'STORY' | 'TIMELINE' | 'BOOK_REVIEW' | 'EXPLAINER' | 'STICKMAN_STORY';
  title: string;
  /** Colour of the soft light the card casts on the flipping ring. */
  glow: string;
  byline: string;
  synopsis: string;
  action: string;
  stats: MorphStat[];
  scenes: MorphScene[];
}

/** A picture every eight seconds, in a wide frame, for every format. Only what differs between formats is shown:
    the preset's usual length and how many pictures that makes. (The 16:9 shape and 8 s pace were the same on every card.) */
const stats = (minutes: number): MorphStat[] => [
  { value: `${minutes} min`, label: 'Usual length' },
  { value: String(Math.round((minutes * 60) / 8)), label: 'Pictures' },
];

const P = (slug: string, n: number) => `/showcase/proof/scenes/${slug}-0${n}.jpg`;

/**
 * Six kinds of video, each shown in that kind's own picture style. Since 19 Dec 2026 every picture here comes from the
 * current picture tool: the Storybook, Timeline and Book review cards show the paintings of real videos made in the app
 * (src/brand/showcase.ts), and the Story card shows a picture made with the same tool for this page. The Stickman
 * picture was made in Canva and the Explainer picture drawn by hand on 25 Dec 2026 (all in public/landing/new). The words and the numbers come from how each format is written and paced.
 */
export const FORMAT_CARDS: FormatCard[] = [
  {
    format: 'STORY',
    title: 'Story',
    glow: '#5f8f96',
    byline: 'Told with a twist',
    synopsis: 'One main character, rising tension, a payoff at the end. A rise and fall, a last days story or a twist ending, in cinematic paintings.',
    action: 'Make a story',
    stats: stats(10),
    scenes: [
      { src: '/landing/new/hero-a.jpg', alt: 'A traveller in a red cloak on a hillside looks up at a floating castle with waterfalls under a full moon', focus: '62% 50%' },
      { src: '/landing/new/hero-c.jpg', alt: 'A great whale glides through pink dawn clouds above a cliffside town', focus: '45% 50%' },
    ],
  },
  {
    format: 'STICKMAN_STORY',
    title: 'Stickman story',
    glow: '#7fa36a',
    byline: 'Funny what-if stories',
    synopsis: 'A what-if question, acted out by stick figures on bright cartoon backgrounds. Short, quick and made to be shared.',
    action: 'Make a stickman story',
    stats: stats(8),
    scenes: [
      { src: '/landing/new/format-stickman.jpg', alt: 'A stick figure girl with braids and a red dress holds a daisy in a flowery green valley', focus: '50% 50%' },
      { src: P('put-off-stickman', 2), alt: 'A stick figure wrestles a brown bear in a cartoon forest', focus: '50% 50%' },
      { src: P('put-off-stickman', 1), alt: 'A panicking stick figure beside a pink brain on yellow', focus: '50% 50%' },
      { src: P('put-off-stickman', 4), alt: 'A stick figure lies awake in bed at night beside an alarm clock', focus: '40% 50%' },
      { src: P('put-off-stickman', 3), alt: 'A smiling stick figure cleans a white kitchen', focus: '50% 50%' },
    ],
  },
  {
    format: 'TIMELINE',
    title: 'Timeline',
    glow: '#a98f5c',
    byline: 'A date on every scene',
    synopsis: 'A journey through time with a date on every scene. In order, then against now, or as a countdown, in ink on aged parchment.',
    action: 'Make a timeline',
    stats: stats(12),
    scenes: [
      { src: P('pyramids-timeline', 6), alt: 'Ink and wash drawing of a finished pyramid in the desert', focus: '60% 50%' },
      { src: P('pyramids-timeline', 4), alt: 'A mudbrick ramp winds around a rising pyramid under moonlight', focus: '55% 50%' },
      { src: P('pyramids-timeline', 3), alt: 'A stone block on a wooden sledge crosses wet sand', focus: '50% 50%' },
      { src: P('pyramids-timeline', 2), alt: 'A copper chisel cuts a limestone block at the quarry', focus: '50% 50%' },
    ],
  },
  {
    format: 'STORY',
    title: 'Storybook',
    glow: '#8a9a4e',
    byline: 'Hand-painted, for all ages',
    synopsis: 'A gentle story told in hand-painted pictures, with soft colour and detailed scenery. Pick the Storybook style on the new video form.',
    action: 'Make a storybook',
    stats: stats(8),
    scenes: [
      { src: P('lost-girl-storybook', 1), alt: 'A girl with braids runs between tall pines in morning sun', focus: '50% 50%' },
      { src: P('lost-girl-storybook', 5), alt: 'Two children with a light in a dark blue forest', focus: '50% 50%' },
      { src: P('lost-girl-storybook', 2), alt: 'The girl looks up at a great old tree in the forest', focus: '50% 50%' },
      { src: P('lost-girl-storybook', 6), alt: 'The girl wrapped in a blanket on a sunny porch', focus: '50% 40%' },
    ],
  },
  {
    format: 'BOOK_REVIEW',
    title: 'Book review',
    glow: '#9a6b42',
    byline: 'Big ideas, small stories',
    synopsis: 'The big ideas of a book, taught through small stories. A big idea breakdown, five lessons or whether to read it, in cinematic photographs.',
    action: 'Review a book',
    stats: stats(10),
    scenes: [
      { src: P('morrie-book-review', 1), alt: 'An old professor smiles in his study full of books', focus: '40% 40%' },
      { src: P('morrie-book-review', 3), alt: 'An empty bench under a great oak in autumn mist', focus: '50% 50%' },
      { src: P('morrie-book-review', 4), alt: 'An old man looks out of a rainy window', focus: '35% 50%' },
      { src: P('morrie-book-review', 6), alt: 'An old man walks down a sunny garden path', focus: '50% 40%' },
    ],
  },
  {
    format: 'EXPLAINER',
    title: 'Explainer',
    glow: '#4568b0',
    byline: 'One idea, made clear',
    synopsis: 'A programming idea explained step by step, with highlighted code and diagrams, in clean flat vector pictures on dark navy.',
    action: 'Make an explainer',
    stats: stats(6),
    scenes: [
      { src: '/landing/new/format-explainer.jpg', alt: 'A code window on navy with one line of code lit up in green', focus: '50% 50%' },
      // Real Vidzzora output: the React lesson's code window, playing while the card is open.
      { src: '/landing/tiles/code-explainer.jpg', video: '/landing/tiles/code-explainer.mp4', alt: 'A React lesson: the line of code being explained is highlighted', focus: '50% 40%' },
      { src: '/landing/new/explainer.jpg', alt: 'A flat diagram of a settings gear, a database and a browser joined by arrows on navy', focus: '50% 50%' },
    ],
  },
];