/**
 * Real Vidzzora videos, made in the app on 19 Dec 2026 with the current picture tool (Cloudflare FLUX.2 klein), each
 * from the one sentence in `topic`, and left as they came out. Files: public/showcase/proof/<slug>.mp4 and .jpg, and
 * the six scene paintings in public/showcase/proof/scenes/<slug>-0n.jpg. The lines are the projects' own narration;
 * from/to are the scene cuts measured in the video; wave is the narration's loudness, one value a second.
 *
 * 27 Dec 2026: Tasnima asked for her two Rome videos here in place of the pyramids and Tuesdays with Morrie ones.
 * Both are longer than a landing page example should be (5:48 and 1:53), so each file is the video's opening six
 * scenes, cut at a scene change with a short fade; nothing else was changed.
 * Later that day she asked for her clockmaker storybook in place of the lost-girl one; it is the whole video, all
 * eight scenes. How it works follows it too (HowItWorks.tsx).
 * 28 Dec 2026: she asked for a Code Explainer among the examples. It is the opening of her "CSS Tricks That Look
 * Impossible" video: the first trick, nine scenes, cut at a scene change with a short fade. That format draws code
 * cards, not paintings, so its scene pictures are frames of the scenes themselves, before the captions go on.
 */
export interface ShowcaseScene {
  n: number;
  line: string;
  from: number;
  to: number;
  glow: string;
}
export interface ShowcaseVideo {
  slug: string;
  topic: string;
  style: string;
  format: 'STORY' | 'TIMELINE' | 'BOOK_REVIEW' | 'EXPLAINER' | 'STICKMAN_STORY';
  duration: number;
  wave: number[];
  scenes: ShowcaseScene[];
}

export const SHOWCASE: ShowcaseVideo[] = [
 {
  "slug": "clockmaker-storybook",
  "topic": "A lonely clockmaker discovers he can steal one minute from every person in town to save his dying daughter, until the town starts running out of time",
  "style": "Storybook",
  "format": "STORY",
  "duration": 67.33,
  "wave": [
   0.71,
   0.8,
   0.77,
   0.53,
   0.66,
   0.91,
   0.68,
   0.66,
   0.37,
   0.9,
   0.53,
   0.99,
   0.86,
   0.68,
   0.79,
   0.55,
   0.65,
   0.65,
   0.82,
   0.82,
   0.78,
   0.83,
   0.7,
   0.35,
   0.84,
   0.61,
   0.8,
   0.73,
   0.67,
   0.8,
   0.85,
   0.73,
   0.7,
   0.61,
   0.83,
   0.68,
   0.84,
   0.57,
   0.84,
   0.64,
   0.88,
   0.67,
   0.43,
   1.0,
   0.85,
   0.79,
   0.7,
   0.54,
   0.8,
   0.74,
   0.37,
   0.77,
   0.74,
   0.66,
   0.9,
   0.7,
   0.53,
   0.75,
   0.73,
   0.69,
   0.67,
   0.71,
   0.87,
   0.96,
   0.8,
   0.6,
   0.55
  ],
  "scenes": [
   {
    "n": 1,
    "line": "To save his dying daughter, an old clockmaker learned a forbidden secret: he could shave exactly one minute from the lifespan of every person who walked past.",
    "from": 0.0,
    "to": 9.23,
    "glow": "#c6a783"
   },
   {
    "n": 2,
    "line": "Inside his workshop, every stolen minute collected as glowing golden sand inside an intricate brass pocket watch, humming with vibrant life.",
    "from": 9.23,
    "to": 18.47,
    "glow": "#808581"
   },
   {
    "n": 3,
    "line": "Feeding that sand into his daughter's bedside timepiece brought rosy warmth back into her cheeks, convincing him to take even more.",
    "from": 18.47,
    "to": 26.23,
    "glow": "#f0deb8"
   },
   {
    "n": 4,
    "line": "He rigged the town hall clocktower with hidden gears, siphoning entire hours instead of minutes while the unsuspecting villagers slept below.",
    "from": 26.23,
    "to": 34.57,
    "glow": "#87a7bd"
   },
   {
    "n": 5,
    "line": "Within weeks, the villagers withered into frail shadows, collapsing mid-stride on the cobblestones as their remaining years vanished into thin air.",
    "from": 34.57,
    "to": 43.13,
    "glow": "#e9e2c9"
   },
   {
    "n": 6,
    "line": "When the tower chimed its final hollow ring, the valley fell completely silent; every single townsfolk stood frozen like statues.",
    "from": 43.13,
    "to": 51.4,
    "glow": "#5e7c9f"
   },
   {
    "n": 7,
    "line": "Triumphant, the clockmaker rushed home clutching an hourglass brimming with centuries of stolen time, ready to make his child truly immortal.",
    "from": 51.4,
    "to": 59.5,
    "glow": "#c3a67b"
   },
   {
    "n": 8,
    "line": "Yet when he poured the sand, her clock spun violently backward, unwinding her stolen hours until she vanished from his arms forever.",
    "from": 59.5,
    "to": 67.33,
    "glow": "#aeb9bf"
   }
  ]
 },
 {
  "slug": "rome-empire-timeline",
  "topic": "From a small city to ruling the known world, and the moments that brought it down",
  "style": "History timeline",
  "format": "TIMELINE",
  "duration": 53.33,
  "wave": [
   0.64,
   0.42,
   0.63,
   0.72,
   0.8,
   0.89,
   0.71,
   0.39,
   0.44,
   0.71,
   0.63,
   0.75,
   0.35,
   1.0,
   0.68,
   0.55,
   0.64,
   0.37,
   0.78,
   0.57,
   0.73,
   0.41,
   0.72,
   0.72,
   0.73,
   0.77,
   0.24,
   0.84,
   0.66,
   0.73,
   0.75,
   0.54,
   0.73,
   0.64,
   0.34,
   0.84,
   0.55,
   0.55,
   0.67,
   0.48,
   0.9,
   0.8,
   0.42,
   0.52,
   0.94,
   0.25,
   0.94,
   0.62,
   0.68,
   0.55,
   0.56,
   0.57,
   0.24
  ],
  "scenes": [
   {
    "n": 1,
    "line": "Have you ever built a tower of blocks, watching it grow taller until one small shift brings the whole magnificent structure crashing down?",
    "from": 0.0,
    "to": 8.8,
    "glow": "#f0e5cd"
   },
   {
    "n": 2,
    "line": "That is the exact story of history's most famous civilization, rising from muddy riverbanks to conquer continents before crumbling into dust.",
    "from": 8.8,
    "to": 18.4,
    "glow": "#ece1c6"
   },
   {
    "n": 3,
    "line": "We see the marble statues and grand arches, but what was the secret engine that powered this unstoppable human machine forward?",
    "from": 18.4,
    "to": 27.1,
    "glow": "#dbc191"
   },
   {
    "n": 4,
    "line": "How does a tiny settlement grow to rule the world, only to collapse from within? Let us walk through the centuries to find out.",
    "from": 27.1,
    "to": 35.27,
    "glow": "#d4c3a9"
   },
   {
    "n": 5,
    "line": "In the beginning, it was just a cluster of thatched huts on seven hills, hiding behind simple wooden fences from fierce neighbors.",
    "from": 35.27,
    "to": 43.7,
    "glow": "#f6ecd1"
   },
   {
    "n": 6,
    "line": "Survival demanded discipline, forcing farmers to become soldiers and turning every setback into a fierce lesson in tactical adaptation.",
    "from": 43.7,
    "to": 53.33,
    "glow": "#ead0a7"
   }
  ]
 },
 {
  "slug": "rome-day-money",
  "topic": "Food, money, gladiators and laws, and how long a modern person would actually last",
  "style": "Money story",
  "format": "EXPLAINER",
  "duration": 60.47,
  "wave": [
   0.62,
   0.83,
   0.66,
   0.82,
   0.71,
   0.66,
   0.74,
   0.62,
   0.42,
   1.0,
   0.65,
   0.63,
   0.56,
   0.78,
   0.65,
   0.96,
   0.66,
   0.62,
   0.35,
   0.94,
   0.67,
   0.61,
   0.55,
   0.49,
   0.74,
   0.88,
   0.67,
   0.65,
   0.96,
   0.62,
   0.7,
   0.58,
   0.91,
   0.68,
   0.56,
   0.82,
   0.84,
   0.74,
   0.5,
   0.2,
   0.75,
   0.72,
   0.8,
   0.87,
   0.64,
   0.29,
   0.9,
   0.86,
   0.61,
   0.45,
   0.74,
   0.76,
   0.63,
   0.91,
   0.68,
   0.47,
   0.81,
   0.77,
   0.57,
   0.68
  ],
  "scenes": [
   {
    "n": 1,
    "line": "Most days you spend worrying about rent and the grocery bill. But what if you had to survive on a Roman soldier's rations?",
    "from": 0.0,
    "to": 8.8,
    "glow": "#d1d1bf"
   },
   {
    "n": 2,
    "line": "Imagine trading your laptop for a shield and your paycheck for a pile of grain. How long could you really last before disease or hunger struck?",
    "from": 8.8,
    "to": 18.9,
    "glow": "#cbba82"
   },
   {
    "n": 3,
    "line": "The Roman legions were famous for their discipline and their stomachs. Their secret? A strict legal diet enforced by imperial law.",
    "from": 18.9,
    "to": 28.03,
    "glow": "#a9b390"
   },
   {
    "n": 4,
    "line": "But laws meant for soldiers often starved civilians who dared to hoard or bake without permission. A single loaf could mean the difference between life and execution.",
    "from": 28.03,
    "to": 39.97,
    "glow": "#b9ab7e"
   },
   {
    "n": 5,
    "line": "Records show bread prices spiked during wars, and hoarders were publicly flogged. The state controlled the corn dole like a modern paycheck.",
    "from": 39.97,
    "to": 49.67,
    "glow": "#f6f1d5"
   },
   {
    "n": 6,
    "line": "What happened when a citizen broke the grain laws? The courts were swift, and the penalties were severe. No trial by jury, just the centurion's word.",
    "from": 49.67,
    "to": 60.47,
    "glow": "#cae1c7"
   }
  ]
 },
 {
  "slug": "put-off-stickman",
  "topic": "Why we put things off until tomorrow",
  "style": "Stickman story",
  "format": "STICKMAN_STORY",
  "duration": 47.0,
  "wave": [
   0.83,
   0.75,
   0.67,
   0.64,
   0.83,
   0.81,
   0.7,
   0.61,
   0.71,
   0.76,
   0.68,
   0.94,
   0.62,
   0.8,
   0.78,
   0.53,
   0.6,
   0.88,
   0.83,
   0.98,
   0.85,
   0.6,
   0.84,
   0.56,
   0.55,
   0.97,
   0.79,
   0.87,
   0.71,
   0.66,
   0.82,
   0.51,
   0.8,
   0.81,
   0.39,
   0.87,
   0.82,
   0.68,
   0.96,
   0.43,
   0.76,
   0.62,
   0.61,
   1.0,
   0.76,
   0.9,
   0.43
  ],
  "scenes": [
   {
    "n": 1,
    "line": "Ever wonder why you leave every single task until the absolute last minute, staring at a blank wall while panic slowly sets in?",
    "from": 0.0,
    "to": 7.67,
    "glow": "#fcee82"
   },
   {
    "n": 2,
    "line": "Your brain looks at a simple chore and instantly treats it like wrestling a wild bear, screaming that you should definitely do it tomorrow.",
    "from": 7.67,
    "to": 15.67,
    "glow": "#fdfffc"
   },
   {
    "n": 3,
    "line": "Instead of working, you suddenly become obsessed with cleaning your entire room or reorganizing spices you have never even used once in life.",
    "from": 15.67,
    "to": 24.4,
    "glow": "#fcfdfb"
   },
   {
    "n": 4,
    "line": "Time ticks away while you watch thirty consecutive tutorial videos about building boats out of toothpicks at two in the morning.",
    "from": 24.4,
    "to": 31.77,
    "glow": "#58b4e9"
   },
   {
    "n": 5,
    "line": "Then the deadline arrives like a runaway freight train, forcing you to type at superhuman speed with tears of pure regret streaming down.",
    "from": 31.77,
    "to": 40.13,
    "glow": "#edceb1"
   },
   {
    "n": 6,
    "line": "You survive by the skin of your teeth, proudly swear you will never do it again, and immediately do it again tomorrow.",
    "from": 40.13,
    "to": 47.0,
    "glow": "#fccf56"
   }
  ]
 },
 {
  "slug": "css-tricks-code",
  "topic": "CSS tricks that look impossible",
  "style": "Code explainer",
  "format": "EXPLAINER",
  "duration": 67.57,
  "wave": [
   0.67,
   0.62,
   0.67,
   0.6,
   0.6,
   0.62,
   0.38,
   0.82,
   0.9,
   0.63,
   0.43,
   0.82,
   0.75,
   0.68,
   0.54,
   0.88,
   0.54,
   0.6,
   0.69,
   0.63,
   0.66,
   0.82,
   0.85,
   0.36,
   0.78,
   0.72,
   0.62,
   1.0,
   0.65,
   0.5,
   0.7,
   0.58,
   0.74,
   0.63,
   0.77,
   0.5,
   0.95,
   0.56,
   0.38,
   0.71,
   0.93,
   0.82,
   0.44,
   0.9,
   0.75,
   0.46,
   0.69,
   0.82,
   0.67,
   0.75,
   0.72,
   0.66,
   0.73,
   0.54,
   0.87,
   0.54,
   0.91,
   0.76,
   0.63,
   0.43,
   0.72,
   0.65,
   0.5,
   0.88,
   0.79,
   0.79,
   0.65
  ],
  "scenes": [
   {
    "n": 1,
    "line": "Have you ever stared at a website layout and thought that is completely impossible with pure CSS?",
    "from": 0.0,
    "to": 6.77,
    "glow": "#3f8fb8"
   },
   {
    "n": 2,
    "line": "Every frontend developer hits a wall where standard styles fail, forcing them to write clunky JavaScript code.",
    "from": 6.77,
    "to": 14.73,
    "glow": "#3f8fb8"
   },
   {
    "n": 3,
    "line": "Today we answer the central question: how can CSS achieve impossible layouts without using any JavaScript at all?",
    "from": 14.73,
    "to": 23.8,
    "glow": "#5b6fc4"
   },
   {
    "n": 4,
    "line": "Our first trick is the container query style map using modern CSS custom properties and clever cascade layers.",
    "from": 23.8,
    "to": 32.3,
    "glow": "#4aa3c8"
   },
   {
    "n": 5,
    "line": "We start with the container type inline size property, telling the browser to listen to changes.",
    "from": 32.3,
    "to": 39.07,
    "glow": "#4aa3c8"
   },
   {
    "n": 6,
    "line": "Next, the state variable holds our initial value, acting as a fallback before any layout shifts happen.",
    "from": 39.07,
    "to": 46.57,
    "glow": "#4aa3c8"
   },
   {
    "n": 7,
    "line": "Then we define the at container rule, targeting elements when the container reaches four hundred pixels wide.",
    "from": 46.57,
    "to": 54.17,
    "glow": "#7a5cc0"
   },
   {
    "n": 8,
    "line": "Inside this rule, we target the card selector to update our custom property.",
    "from": 54.17,
    "to": 59.7,
    "glow": "#7a5cc0"
   },
   {
    "n": 9,
    "line": "Finally, the state property switches to expanded, letting child elements react dynamically without JavaScript.",
    "from": 59.7,
    "to": 67.57,
    "glow": "#7a5cc0"
   }
  ]
 }
];

export const pad = (n: number) => String(n).padStart(2, '0');
export const clock = (s: number) => `${Math.floor(s / 60)}:${pad(Math.floor(s % 60))}`;
export const still = (slug: string, n: number) => `/showcase/proof/scenes/${slug}-${pad(n)}.jpg`;

/** The lost-girl storybook. No longer one of the examples, but How it works still follows it (Tasnima, 27 Dec: "use previous one"). */
export const HOW_VIDEO: ShowcaseVideo = {
 "slug": "lost-girl-storybook",
 "topic": "A girl playing in the woods gets lost",
 "style": "Storybook",
 "format": "STORY",
 "duration": 42.1,
 "wave": [
  0.59,
  0.91,
  0.66,
  0.71,
  0.72,
  0.76,
  0.34,
  0.9,
  0.78,
  0.64,
  0.74,
  0.76,
  0.75,
  0.67,
  0.55,
  0.96,
  0.7,
  0.85,
  0.58,
  0.84,
  0.6,
  0.33,
  0.95,
  0.7,
  0.64,
  0.83,
  0.86,
  0.47,
  1.0,
  0.8,
  0.64,
  0.79,
  0.75,
  0.59,
  0.66,
  0.72,
  0.74,
  0.63,
  0.79,
  0.86,
  0.69,
  0.54
 ],
 "scenes": [
  {
   "n": 1,
   "line": "She thought chasing the glowing blue butterfly was a fun game, until the familiar trees turned into a maze of endless shadows.",
   "from": 0.0,
   "to": 7.23,
   "glow": "#ceca9a"
  },
  {
   "n": 2,
   "line": "Panic set in as her hurried footsteps echoed through the quiet forest, and every path she chose seemed to lead deeper into darkness.",
   "from": 7.23,
   "to": 14.63,
   "glow": "#6f9090"
  },
  {
   "n": 3,
   "line": "The sun dipped below the horizon, plunging the woods into a chilling blackness where every rustle in the bushes felt alive.",
   "from": 14.63,
   "to": 21.77,
   "glow": "#9db2c5"
  },
  {
   "n": 4,
   "line": "She squeezed her eyes shut and whispered for her mother, hoping against hope that someone might hear her faint voice.",
   "from": 21.77,
   "to": 28.2,
   "glow": "#b09d71"
  },
  {
   "n": 5,
   "line": "Then, a warm beam of light cut through the distant branches, revealing a search party flashbeam sweeping across the forest floor.",
   "from": 28.2,
   "to": 35.5,
   "glow": "#729aab"
  },
  {
   "n": 6,
   "line": "She never chased a butterfly into the deep woods again, learning that some games are far too dangerous to play alone.",
   "from": 35.5,
   "to": 42.1,
   "glow": "#ddd39f"
  }
 ]
};
