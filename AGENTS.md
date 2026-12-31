# Project Rules

## Challenge Assumptions & Align Before Deciding
- Do not agree blindly. The user can be wrong or miss edge cases, security risks, or architectural trade-offs.
- Before settling on a solution, constructively challenge assumptions, point out flaws or better alternatives, and ask focused clarifying questions until both sides are fully aligned on the same page.
- Only proceed once we have mutually agreed on the conclusion.

## Plan & Approval Before Code Changes
- Before making any change in the code, first explain the issue and **why it is happening in simple, plain words**.
- Next, present a clear, concise plan for the solution and **wait for the user's explicit approval**.
- Only start editing code after the user approves the plan. (Skip only when the user explicitly asks to apply a change immediately, or when updating this rules file.)

## GitHub Sync
- After every completed code change in this repository, automatically stage, commit with a clear message, and push to the current GitHub remote branch (`origin/main`) unless the user explicitly says not to push.
- Never commit secrets (`.env`, `.env.development`, `.env.production`, credentials) or build/temp artifacts ignored by `.gitignore`.
- Mention the commit hash and any new Prisma migration(s) in the response so the user knows what to pull and migrate on the server.

## Verification
- Never run `build`, `typecheck`, `lint`, or tests automatically. The user will run them and report back any errors to fix.

## Plain Language UI
- This application is used by non-technical people. Always use simple, everyday words in UI labels, buttons, badges, helper text, and error messages (avoid accounting/engineering jargon like "minor units", "IOU clawback", "entry group", or raw enum names).
