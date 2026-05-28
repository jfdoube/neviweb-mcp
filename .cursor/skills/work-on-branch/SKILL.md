---
name: work-on-branch
description: >-
  Ensures all code changes happen on a feature branch, never directly on
  master/main. Use when starting implementation, editing files, committing,
  creating PRs, or any git workflow that would modify the repository.
---

# Work on a Branch

Never commit or leave work on `master`, `main`, or the repo default branch. Use a dedicated feature branch for every change.

## Before making changes

1. Check the current branch:
   ```bash
   git branch --show-current
   git status
   ```
2. If on `master`, `main`, or the default branch → create and switch to a feature branch **before** editing files.
3. If already on a feature branch with related work → stay on it unless the user asks for a new branch.

## Creating a branch

Use a short, descriptive name:

```
<type>/<short-description>
```

Examples: `fix/session-cache`, `feat/neviweb-locations`, `docs/readme-auth`

```bash
git checkout -b <branch-name>
```

If uncommitted changes exist on the default branch, create the branch first — they move with the checkout.

## During work

- Stage and commit only on the feature branch.
- Do not merge into `master`/`main` unless the user explicitly asks.
- Do not push to `master`/`main` unless the user explicitly asks.

## Pull requests

- Open PRs from the feature branch into the default branch.
- Never open a PR with the default branch as the head/source branch.

## Exceptions

Only work directly on `master`/`main` when the user **explicitly** says to (e.g. "commit directly to main", "hotfix on master").

## Quick checklist

```
- [ ] Not on master/main/default branch
- [ ] Branch name describes the change
- [ ] Commits go to the feature branch
- [ ] PR targets default branch from feature branch
```
