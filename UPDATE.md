# Update an Office (playbook for a Grok Bot)

The owner asked you to update their office from `https://github.com/kungFuDOOM/office-kit`. Their copy is a repo of
their own, made with [SETUP.md](SETUP.md). You take the new code from the kit and keep everything that is theirs.

The rules of SETUP.md apply here too: **APPROVAL NEEDED** marks a step you only take after the owner said yes to it,
never print a secret, and keep the owner's repo private.

## Step 1: Fetch the kit

In the checkout of the owner's office, on its main branch:

```sh
git status                 # must be clean. If not, ask the owner what to do with the changes
git pull --ff-only
git remote get-url upstream 2>/dev/null || git remote add upstream https://github.com/kungFuDOOM/office-kit
git remote get-url upstream    # must be the kit. If it is something else, stop and ask
git fetch upstream
git log --oneline HEAD..upstream/main
git switch -c update-office
```

If the log is empty, the office is up to date. Tell the owner and stop.

## Step 2: Merge

```sh
git merge upstream/main
```

If git says the histories are unrelated (the copy was made without the kit's history), do not force it through
blindly: run `git merge --allow-unrelated-histories upstream/main` and check every conflict by the rules below.

Resolve conflicts this way: **their content wins, upstream code comes in.**

| What | Keep |
| --- | --- |
| `office.config.json` (team, names, office name, repos) | Theirs |
| Character art in `public/assets/`, `art-source/`, `src/config/custom-sprites.json` | Theirs. Add new upstream files beside them |
| `public/assets/world.json` | Both: upstream's rooms, plus their character entries and any room changes of theirs |
| Their other changes (texts, colors, features, `.env.example` notes) | Theirs, fitted into the new code |
| Code in `api/`, `src/`, `scripts/`, `tests/` that they did not change | Upstream |
| `kit-version.json` | Upstream, or the office keeps asking for the update |

A merge can also change a file of theirs without a conflict. Check that it did not:

```sh
git diff HEAD -- office.config.json src/config/custom-sprites.json public/assets
```

If you cannot keep both their change and the new code, ask the owner. Never throw their work away.

## Step 3: Check

```sh
npm ci
npm run typecheck && npm test && npm run build
```

All three must pass. Fix what the merge broke, without weakening their content or removing tests. Then commit the
merge.

## Step 4: Deploy

**APPROVAL NEEDED** before pushing and deploying. Tell the owner which version comes in (`kit-version.json`), what is
new, and how you settled each conflict.

```sh
git switch main
git merge --ff-only update-office
git push
npx vercel --prod      # skip if the project already deploys on every push
```

New database tables are created by the app itself. Do not run migrations, and do not point the office at another
database. Then repeat step 7 of SETUP.md, which checks that strangers are refused.

## Step 5: New setup steps

Compare SETUP.md with what this office already has, and offer the owner each part that is new. Each keeps its own
approvals.

- **Give your bots tasks** (from 1.1.0): needs `OFFICE_TASK_WEBHOOK_URL` and `OFFICE_TASK_WEBHOOK_SECRET`.
  `npx vercel env ls production` shows whether they are there, by name only.

## Finally

Tell the owner the new version, what changed, and anything that did not work.
