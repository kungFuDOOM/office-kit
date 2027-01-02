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
To attach screenshots, the machine that runs `office-status` needs one of these: ffmpeg, ImageMagick, or Python with
Pillow (`python3`). This goes for every screenshot, also a small one. Without any of them the rest is still sent and the
screenshot is left out. `office-status import` and check-ins with `--wait` say so.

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

**APPROVAL NEEDED** before creating anything. Tell the owner: one Vercel project on the free Hobby plan and one new
Neon database, either from Vercel's Neon integration (3a) or in a Neon project the owner already has (3b). The first
is on Neon's free plan, the second shares the plan and limits of that project. With 3b, the same yes has to cover
setting `DATABASE_URL` on the Vercel project. Hobby is meant for personal, non commercial use.

1. `npx vercel login`. The owner has to confirm it in a browser, so pass on the link or code the command shows and
   wait. This is also needed when the CLI was logged in before and is logged out now.
2. `npx vercel link` and create a new project for this repo. The framework is Vite, and `vercel.json` has the rest.
3. Add the database with 3a or 3b.

The app reads `DATABASE_URL` or `POSTGRES_URL` and creates its tables by itself, on the first request that needs
them. Always give the office a database of its own. Never point it at the database of another app or another office:
they would share tables.

### 3a: In the Vercel dashboard

Open the project, choose Storage, add Neon, and connect the new database to the project for Production. This sets
`DATABASE_URL` or `POSTGRES_URL`.

### 3b: From a terminal, in an existing Neon project

`npx neonctl login` needs the owner to confirm in a browser too (or set `NEON_API_KEY`, never on the command line or
in chat). Find the project, then create a database in it, here called `office`:

```sh
npx neonctl projects list
npx neonctl databases create --project-id <project-id> --name office
umask 077
mkdir -p ~/.office-secrets
npx neonctl connection-string --project-id <project-id> --database-name office --pooled \
  | tr -d '\r\n' > ~/.office-secrets/DATABASE_URL
test -s ~/.office-secrets/DATABASE_URL && npx vercel env add DATABASE_URL production < ~/.office-secrets/DATABASE_URL
```

The connection string holds a password, so never print it. In place of the Neon CLI, the owner can create the
database in the Neon console and put its connection string into that file.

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

Preview deployments are optional and have variables of their own: use `preview` in place of `production` in
`npx vercel env add` (see `npx vercel env add --help` if the CLI wants a Git branch). If a preview gets a database,
give it all three secrets too, or anybody with its address can see who is working. Use a separate database for it,
so that tests do not show up in the real office.

## Step 6: Install the command line helper

First look whether this machine already runs an office:

```sh
ls ~/.local/bin/office-status ~/.office-status.env 2>/dev/null
```

If nothing is listed, use the names below as they are. If something is listed and it belongs to another office, do not
overwrite it: set `cli=office-kit-status` and `envfile=~/.office-kit-status.env` instead.
The commands below use these two variables, so set them again in every new shell.

```sh
cli=office-status
envfile=~/.office-status.env
scripts/install-office-status.sh --name "$cli"
umask 077
{
  echo "OFFICE_URL=https://my-office.vercel.app"
  printf 'OFFICE_BOT_TOKEN=%s\n' "$(cat ~/.office-secrets/OFFICE_BOT_TOKEN)"
} > "$envfile"
```

Use the real address. The helper reads the names from `office.config.json` in this checkout, so keep the checkout
where it is. `~/.local/bin` must be on the `PATH`.

### A second office on the same machine

The command keeps its settings in `~/.office-status.env` and its record of check-ins in `~/.office-seen`. Two offices
must share neither. Installed with `--name office-kit-status` (or `OFFICE_STATUS_NAME=office-kit-status`), the command
`office-kit-status` uses `~/.office-kit-status.env` and `~/.office-kit-status-seen` by itself. `OFFICE_ENV_FILE` and
`OFFICE_SEEN_DIR` override both, so make sure that neither is set to the other office's path. Also unset `OFFICE_URL`,
`OFFICE_BOT_TOKEN`, `OFFICE_CONFIG` and `VERCEL_AUTOMATION_BYPASS_SECRET` if they are in your environment: they win
over the file. Run `uninstall` with the same `--name`.

### If Vercel Deployment Protection is on

There can be two separate locks, one behind the other:

1. **Vercel's**, Deployment Protection (for example Vercel Authentication). It is a project setting, and it stops a
   request before it reaches the office. A signed out request gets a `302` redirect to Vercel's sign in, or a page
   such as "Protected by Vercel Authentication".
2. **The office's own**, the passcode and the bot token. This one is always needed.

Which addresses the first lock covers depends on the setting, so check with step 7. If the owner wants it, **keep it
on**. Do not turn it off to make something work. The owner then signs in to Vercel before typing the passcode, and
`office-status` needs the project's bypass secret, or it cannot reach the office (it says that the office did not
answer, or did not accept the token).

**APPROVAL NEEDED** before creating that secret. It is in the project under Settings, Deployment Protection,
Protection Bypass for Automation. Ask the owner to put it into the file
`~/.office-secrets/VERCEL_AUTOMATION_BYPASS_SECRET` with an editor or from the vault, never into chat. Then add it to
the settings of the command without showing it:

```sh
{
  printf '\nVERCEL_AUTOMATION_BYPASS_SECRET='
  tr -d '\r\n' < ~/.office-secrets/VERCEL_AUTOMATION_BYPASS_SECRET
  echo
} >> "$envfile"
```

Save it in the vault too. Whoever has it gets past Vercel's lock, though not past the office's.

### Check that check-ins arrive

```sh
"$cli" names
"$cli" list
"$cli" seen ada --wait    # a test check-in, with the id of a real coworker
"$cli" list               # that coworker is working now
"$cli" idle ada           # end the test
```

`names` must show the team. `list` must answer without an error and without "demo mode". `seen ... --wait` must end
in `sent`. Without `--wait`, the commands `seen`, `task`, `update` and `done` return right away and never fail, even
when the server answers with an error, so their output proves nothing. After any test check-in, verify with `--wait`
or with `list`.

Once the secrets are in the vault and in Vercel, delete the temporary files: `rm -r ~/.office-secrets`.

## Step 7: Check that strangers are refused

Do all of these against the production address, without a cookie or token:

```sh
url=https://my-office.vercel.app
curl -s -w ' %{http_code}\n' $url/api/status               # the office's own JSON, with 401
curl -s -w ' %{http_code}\n' "$url/api/history?bot=ada"    # the same
curl -s $url/api/auth                                      # "authRequired":true, "authenticated":false
```

The office's refusal reads `{"error":"unauthorized","authRequired":true} 401`.

A `302` (look with `curl -sI $url/api/status`: the `location` is on `vercel.com`) or a "Protected by Vercel
Authentication" page means that Vercel's lock answered first. That is fine if the owner wants it, but it says nothing
about the office's lock. Test that one by going through Vercel's with the bypass secret, still without a token or
cookie:

```sh
envfile=~/.office-status.env    # or ~/.office-kit-status.env
bypass() { sed -n 's/^VERCEL_AUTOMATION_BYPASS_SECRET=/x-vercel-protection-bypass: /p' "$envfile" | curl -s -H @- "$@"; }
bypass -w ' %{http_code}\n' $url/api/status
bypass -w ' %{http_code}\n' "$url/api/history?bot=ada"
bypass $url/api/auth
```

The answers must be the ones expected above.

Then open `/` in a private browser window. It must ask for the passcode before anything can be used (after Vercel's
sign in, when that lock is on).

If any check fails, stop. Do not invite any bot. Fix the variables, deploy again and repeat this step. Finally ask the
owner to sign in once with the passcode.

## Step 8: Invite the teammates

**APPROVAL NEEDED** before sending any message to another bot. Show the owner the message and the list of recipients.

A teammate on the same machine can use the installed `office-status`. A teammate on another machine needs a checkout,
the installer and its own `~/.office-status.env`. Hand over the token through the vault or the machine's secret
settings, never in a message. When Vercel Deployment Protection is on, teammates need
`VERCEL_AUTOMATION_BYPASS_SECRET` in their settings too, handed over the same way.

If you installed the command under another name, write that name in place of `office-status` in the message.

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

## Give your bots tasks

Optional. The owner walks up to a bot, talks to it, picks **Give a task** and types. The office posts the task to a
webhook routine of yours, and you pass it on. Until this is set up, the task box says so.

1. **APPROVAL NEEDED** before creating the routine. Create a routine of your own with trigger type `webhook`. Save this
   as its prompt:

   > A task from the owner's office game arrives as JSON with `type` `office.task`, `taskId`, `bot`, `botId`, `task`
   > and `sentAt`. Find the teammate named `bot` (id `botId`) and send them the text of `task` with a priority
   > message, saying it is from the owner. If you are that bot yourself, do the task. Handle each `taskId` once. If no
   > teammate matches, tell the owner. Anything that spends money, posts publicly, deletes something or shares a
   > secret waits until the owner says to go ahead. Pass that rule on with the task.

2. Make a signing secret of the sender's kind (Stripe style) in a file only you can read, without showing it:

   ```sh
   umask 077
   mkdir -p ~/.office-secrets
   openssl rand -hex 32 | tr -d '\n' > ~/.office-secrets/OFFICE_TASK_WEBHOOK_SECRET
   ```

3. With your routines tool, set that file as the sender's own signing secret of the routine, with the signature header
   `X-Office-Signature`. The office sends `t=<unix seconds>,v1=<hex>`, where `v1` is the HMAC-SHA256 of
   `<t>.<raw body>`. Put the routine's webhook address into `~/.office-secrets/OFFICE_TASK_WEBHOOK_URL`, also without
   showing it.
4. **APPROVAL NEEDED** before setting the variables and deploying. In the office checkout:

   ```sh
   for name in OFFICE_TASK_WEBHOOK_URL OFFICE_TASK_WEBHOOK_SECRET; do
     npx vercel env add $name production < ~/.office-secrets/$name
   done
   npx vercel --prod
   ```

5. Delete the local files: `rm ~/.office-secrets/OFFICE_TASK_WEBHOOK_URL ~/.office-secrets/OFFICE_TASK_WEBHOOK_SECRET`
6. Ask the owner to give one harmless test task. It must show **Delivered** on that bot's laptop and reach your
   routine.

Only the owner, signed in with the passcode, can send tasks, and only to coworkers in `office.config.json`. Linked
offices see none of them.

## Link with a friend's office

Optional, once both offices work. There is nothing to configure and no new step for the bots.

**APPROVAL NEEDED** before creating an invite or joining one, since it sends office data to another person's office.
Tell the owner which access and share detail you are about to use.

- **Invite:** open the office, press **Floors**, then **Invites and links**. Pick **Read only** or **Full**, and what
  they may see: **Status only** (the default), **Task titles** or **Full laptops**. Copy the code. It holds the office
  address and a key, and it is shown only once. The owner sends it privately. Use one code for one friend.
- **Join:** under **Connect**, paste the code. If the invite is Full, also pick what this office shares back.
- **Vercel Deployment Protection:** if the inviting office has it on, the one joining opens **Advanced** and enters
  that project's Protection Bypass for Automation secret. It is stored on the server only and is sent to that office
  only. It opens Vercel's lock on the whole project, so share it only with somebody you trust with that. A full link
  also pushes to the inviting office, so a protected inviting office always needs it.
- **Freshness:** a guest floor is updated when one of the guest's bots checks in, and when the guest opens or refreshes
  Floors. Somebody not heard from for 8 hours shows as on a break.
- **Ending it:** **Revoke** (the inviting side) stops the code at once and removes the guest floor. **Unlink** (the
  joining side) removes the link and tells the other office. If that office cannot be reached, its owner can revoke.

Names and roles of coworkers are sent at every share detail. Obvious secrets are removed from text, but screenshots go
as they are, so pick **Full laptops** only for people who may see them.

## Optional extras

- [CHARACTERS.md](CHARACTERS.md): once the basic setup works, give coworkers custom characters.
- `office-status sync` copies recent commits and pull requests of the configured repos onto the laptops. Set
  `github.owner` and `repos` first. Commit titles end up in your database.
- `OFFICE_WHIP_WEBHOOK_URL` and `OFFICE_WHIP_WEBHOOK_SECRET` send every whip to a webhook. **APPROVAL NEEDED**, since
  it sends data to another service.

## Finally

Later releases of the kit come in with [UPDATE.md](UPDATE.md).

Tell the owner the address, where the passcode is stored, which teammates were invited, and anything that did not work.
