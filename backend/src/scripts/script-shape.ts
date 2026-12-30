import { Motion, SceneVisual } from '../common/enums';

/** The script JSON in words, for services that take no schema. */
export const SHAPE = `Answer with one JSON object and nothing else, in exactly this shape:
{
  "title": string,
  "structure": string,
  "centralQuestion": string,
  "description": string (2-3 sentences for the YouTube description),
  "tags": string[] (5 to 10 short tags),
  "scenes": [{
    "section": "hook" | "body" | "payoff",
    "narration": string,
    "imagePrompt": string,
    "motion": ${Object.values(Motion).map((m) => `"${m}"`).join(' | ')},
    "visual": ${Object.values(SceneVisual).map((v) => `"${v}"`).join(' | ')},
    "visualSource": string or null (the code itself when visual is "code"; for explainers, the slide spec JSON as a string),
    "timelineDate": string or null,
    "timelineLabel": string or null,
    "title": string or null (1 to 4 words in capitals to show big on screen, about one scene in three)
  }]
}`;
