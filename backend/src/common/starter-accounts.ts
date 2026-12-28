/** Passwords of the seed's sample accounts. They are in the README, so everyone knows them. */
export const STARTER_PASSWORDS = { admin: 'Admin@12345', creator: 'Creator@12345' } as const;

export const isStarterPassword = (password: string) => (Object.values(STARTER_PASSWORDS) as string[]).includes(password);
