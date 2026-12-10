# Infrastructure ownership

Status record after the repository transfer. This is not a statement that the migration is complete.

## Current state

| Component | Owner / location | Notes |
| --- | --- | --- |
| Website repository | `sdahomechoices/sdahc-website` | Transferred from the personal account. Same repository ID. |
| Listings Publisher (GitHub App) | `sdahomechoices`, App ID 5683588 | Installation 190975380, limited to the Website repository. |
| Hosting | Existing Vercel project `sdahc-website`, personal team | Not yet moved to an organisation team. Original domains unchanged. |

## Completed

- Vercel Git reconnection: on 9 December 2026 the existing Vercel project `sdahc-website` was disconnected from the personal repository and reconnected to `sdahomechoices/sdahc-website`. The project's Git link now reports the `sdahomechoices` owner, repository ID 1386599527 and production branch `main`.
- Publisher authentication diagnostic: checked and correct.

No secret values are recorded here. The workflow secrets and variables live in the repository settings.

## Pending

- Preview deployment: no Vercel Preview has yet been confirmed for a pull request in the new repository.
- Post-transfer Production deployment: confirm that a merge to `main` in the new repository produces a production deployment whose Git metadata shows the `sdahomechoices` owner.
- Full publication validation: the listings publish flow has not yet been exercised end to end under the new ownership.
- Decision on moving the Vercel project to an organisation team.
