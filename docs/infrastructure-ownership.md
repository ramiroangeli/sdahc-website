# Infrastructure ownership

Status record after the repository transfer. This is not a statement that the migration is complete.

## Current state

| Component | Owner / location | Notes |
| --- | --- | --- |
| Website repository | `sdahomechoices/sdahc-website` | Transferred from the personal account. Same repository ID. |
| Listings Publisher (GitHub App) | `sdahomechoices`, App ID 5683588 | Installation 190975380, limited to the Website repository. |
| Hosting | Existing Vercel project `sdahc-website`, personal team | Not yet moved to an organisation team. Original domains unchanged. |

No secret values are recorded here. The workflow secrets and variables live in the repository settings.

## Pending

- Post-transfer deployment verification: confirm that a merge to `main` in the new repository produces a production deployment whose Git metadata shows the `sdahomechoices` owner.
- Full publication validation: the listings publish flow has not yet been exercised end to end under the new ownership.
- Decision on moving the Vercel project to an organisation team.
