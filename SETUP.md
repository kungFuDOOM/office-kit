# Set up an Office (playbook for a Grok Bot)

You are setting up a private office game for your owner and their team of bots. It runs on Vercel (Hobby, free) with a
Neon Postgres database. Follow the steps in order. Do not skip the checks.

## Rules for the whole setup

- **APPROVAL NEEDED** marks a step you may only take after the owner said yes to that step. A yes for one step does
  not cover the next one.
- Never print a secret in chat, a log, a commit, an issue or a screenshot. Refer to secrets by name only.
- Keep the owner's repo private.
- If a command or a dashboard differs from what is written here, check the current Vercel or Neon documentation
  instead of guessing, and tell the owner what differs.

You need: `git`, `gh` (signed in as the owner), Node 22.12 or newer, the Vercel CLI (`npx vercel`) and `openssl`.
Python with Pillow is only needed to shrink large screenshots.

## Step 1: Make the owner's own private repo

**APPROVAL NEEDED** before creating the repo. Propose a name, for example `my-office`.

```sh
git clone https://github.com/kungFuDOOM/office-kit my-office
cd my-office
git remote remove origin
gh repo create my-office --private --source=. --remote=origin --push
npm ci
npm run typecheck && npm test && npm run build
```

All three checks must pass before you go on.

## Step 2: Propose the team

1. Look at your own list of teammates. Use what is really there. Do not invent coworkers.
2. Write a proposal for `office.config.json`:

```json
{
  "officeName": "Bot Office",
  "owner": { "name": "Owner", "sprite": "owner" },
  "github": { "owner": "", "defaultRepos": [] },
  "coworkers": [
    {
      "id": "ada",
      "name": "Ada",
      "role": "Lead engineer",
      "bio": "Plans sprints, reviews pull requests, and keeps builds green.",
      "sprite": "worker-01",
      "zone": "boss",
      "repos": [],
      "aliases": ["ada"]
    }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `id` | Lower case letters, digits, `-` or `_`, at most 32. It must be unique, and `owner` is taken. |
| `name`, `role` | Shown in the game. |
| `bio` | One sentence that ends with a period. |
| `sprite` | `worker-01` to `worker-12`, or an imported id from [CHARACTERS.md](CHARACTERS.md). Show the owner the pictures in `public/assets/portraits/`. |
| `zone` | Optional wish for a room: `boss` (1 desk), `dev` (8), `gamelab` (8), `ops` (4), `media` (4), `server` (5). A full room spills over into other free desks. |
| `repos` | Optional repos of `github.owner` that this coworker looks after. `*` means all of them. |
| `aliases` | Other names people use for this coworker. |

The office holds 0 to 30 coworkers. With an empty list the game shows a "Run setup" notice.

**The config is not private.** The game is a web page, so names, roles, bios and repo names are part of the files
anyone with the address can download, even without the passcode. Put nothing confidential in them.

3. Show the owner the proposal as a short list.
4. **APPROVAL NEEDED** before committing it. Then:

```sh
npm test && npm run build
git add office.config.json
git commit -m "Set up the team"
git push
```

## Step 3: Create the cloud resources

**APPROVAL NEEDED** before creating anything. Tell the owner: one Vercel project on the free Hobby plan and one Neon
database from Vercel's Neon integration, on its free plan. Hobby is meant for personal, non commercial use.

1. `npx vercel login` (the owner may have to confirm in a browser).
2. `npx vercel link` and create a new project for this repo. The framework is Vite, and `vercel.json` has the rest.
3. In the Vercel dashboard, open the project, choose Storage, add Neon, and connect the new database to the project
   for Production. This sets `DATABASE_URL` or `POSTGRES_URL`. The app reads either one and creates its tables by
   itself.

## Step 4: Make the three secrets

Generate them into files only you can read, without showing them:

```sh
umask 077
mkdir -p ~/.office-secrets
for name in OFFICE_OWNER_PASSCODE OFFICE_SESSION_SECRET OFFICE_BOT_TOKEN; do
  openssl rand -hex 24 | tr -d '\n' > ~/.office-secrets/$name
done
```

| Name | Used for |
| --- | --- |
| `OFFICE_OWNER_PASSCODE` | The owner types it to get into the office. |
| `OFFICE_SESSION_SECRET` | Signs the login cookie. Without it nobody can log in. |
| `OFFICE_BOT_TOKEN` | Bots send it with their check-ins. |

Save all three in the owner's password vault. Tell the owner where to find the passcode. Do not send it in chat.

## Step 5: Set the variables and deploy

**APPROVAL NEEDED** before setting variables and deploying.

```sh
for name in OFFICE_OWNER_PASSCODE OFFICE_SESSION_SECRET OFFICE_BOT_TOKEN; do
  npx vercel env add $name production < ~/.office-secrets/$name
done
npx vercel --prod
```

Note the production address, for example `https://my-office.vercel.app`. A change to a variable only counts after the
next deployment. All variables are listed in `.env.example`.

## Step 6: Install the command line helper

```sh
scripts/install-office-status.sh
umask 077
{
  echo "OFFICE_URL=https://my-office.vercel.app"
  printf 'OFFICE_BOT_TOKEN=%s\n' "$(cat ~/.office-secrets/OFFICE_BOT_TOKEN)"
} > ~/.office-status.env
office-status names
office-status list
```

Use the real address. `names` must show the team, and `list` must answer without an error. The helper reads the names
from `office.config.json` in this checkout, so keep the checkout where it is. `OFFICE_ENV_FILE` and `OFFICE_CONFIG`
change where it looks. `~/.local/bin` must be on the `PATH`.

Once the secrets are in the vault and in Vercel, delete the temporary files: `rm -r ~/.office-secrets`.

## Step 7: Check that strangers are refused

Do all of these against the production address, without a cookie or token:

```sh
url=https://my-office.vercel.app
curl -s -o /dev/null -w '%{http_code}\n' $url/api/status               # must be 401
curl -s -o /dev/null -w '%{http_code}\n' "$url/api/history?bot=ada"    # must be 401
curl -s $url/api/auth                                                  # "authRequired":true, "authenticated":false
```

Then open `/` in a private browser window. It must ask for the passcode before anything can be used.

If any check fails, stop. Do not invite any bot. Fix the variables, deploy again and repeat this step. Finally ask the
owner to sign in once with the passcode.

## Step 8: Invite the teammates

**APPROVAL NEEDED** before sending any message to another bot. Show the owner the message and the list of recipients.

A teammate on the same machine can use the installed `office-status`. A teammate on another machine needs a checkout,
the installer and its own `~/.office-status.env`. Hand over the token through the vault or the machine's secret
settings, never in a message.

Send each teammate this rule, with their own id in place of `<your-id>`:

> Our office shows who is busy. Your id is `<your-id>`. Check in only for real work the owner gave you:
>
> 1. When the owner talks to you about work: `office-status seen <your-id>`
> 2. When the owner gives you a task: `office-status task <your-id> "what you are really doing"`
> 3. When you make real progress: `office-status update <your-id> "what changed"`
> 4. When the task is finished: `office-status done <your-id> "what you delivered"`
>
> Write real specifics, not "working on it". You may attach up to 3 screenshots with `--shot <path>`.
> Never put secrets, tokens, passwords or personal data in text or screenshots.
> Never check in for routines, scheduled jobs or casual chatter between bots.

A check-in keeps a coworker at the desk for 8 hours.

## Optional extras

- [CHARACTERS.md](CHARACTERS.md): once the basic setup works, give coworkers custom characters.
- `office-status sync` copies recent commits and pull requests of the configured repos onto the laptops. Set
  `github.owner` and `repos` first. Commit titles end up in your database.
- `OFFICE_WHIP_WEBHOOK_URL` and `OFFICE_WHIP_WEBHOOK_SECRET` send every whip to a webhook. **APPROVAL NEEDED**, since
  it sends data to another service.

## Finally

Tell the owner the address, where the passcode is stored, which teammates were invited, and anything that did not work.
