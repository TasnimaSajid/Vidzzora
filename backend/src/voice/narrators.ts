/** The built-in narrators: free Kokoro voices the engine runs itself. */
export interface Narrator {
  id: string;
  name: string;
  description: string;
}

export const NARRATORS: Narrator[] = [
  { id: 'af_heart', name: 'Heart', description: 'Warm American woman' },
  { id: 'af_bella', name: 'Bella', description: 'Bright, lively American woman' },
  { id: 'af_nicole', name: 'Nicole', description: 'Soft, close American woman' },
  { id: 'am_michael', name: 'Michael', description: 'Calm American man' },
  { id: 'am_adam', name: 'Adam', description: 'Steady, deep American man' },
  { id: 'bf_emma', name: 'Emma', description: 'Clear British woman' },
  { id: 'bm_george', name: 'George', description: 'Mature British man' },
  { id: 'bm_fable', name: 'Fable', description: 'British storyteller' },
];

export const NARRATOR_IDS = NARRATORS.map((n) => n.id);
