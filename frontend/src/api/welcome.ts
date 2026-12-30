/** Remembers in this browser that a user has seen the Cloudflare step, so it opens by itself only once. */
const key = (userId: string) => `vidzzora.cloudflare.${userId}`;

export const wasWelcomed = (userId: string) => localStorage.getItem(key(userId)) === 'done';
export const setWelcomed = (userId: string) => localStorage.setItem(key(userId), 'done');
