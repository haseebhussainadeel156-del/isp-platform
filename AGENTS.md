# Project Rules

## Plan & Approval Before Code Changes
- Before making any change in the code, first explain the issue and **why it is happening in simple, plain words**.
- Next, present a clear, concise plan for the solution and **wait for the user's explicit approval**.
- Only start editing code after the user approves the plan. (Skip only when the user explicitly asks to apply a change immediately, or when updating this rules file.)

## GitHub Sync
- After every completed code change in this repository, automatically stage, commit with a clear message, and push to the current GitHub remote branch (`origin/main`) unless the user explicitly says not to push.
- Never commit secrets (`.env`, `.env.development`, `.env.production`, credentials) or build/temp artifacts ignored by `.gitignore`.
- Mention the commit hash and any new Prisma migration(s) in the response so the user knows what to pull and migrate on the server.
