# Project Rules

## GitHub Sync
- After every completed code change in this repository, automatically stage, commit with a clear message, and push to the current GitHub remote branch (`origin/main`) unless the user explicitly says not to push.
- Never commit secrets (`.env`, `.env.development`, `.env.production`, credentials) or build/temp artifacts ignored by `.gitignore`.
- Mention the commit hash and any new Prisma migration(s) in the response so the user knows what to pull and migrate on the server.
