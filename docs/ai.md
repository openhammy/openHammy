# Connect your own AI

openHammy has a connection point for AI apps. An AI app that runs on your own computer, such as Claude
Code, Codex, Cursor, VS Code, Kimi Code or LM Studio, can read your rides, your training plan and your
workouts, and answer questions like "how did Tuesday's ride go compared with the plan?" or "suggest a
workout for tomorrow". It can also add a workout to your own workouts, a workout to your plan and a collection of
workouts to your own collections, when you ask it to. It can look closely at a ride (power through the ride, best
efforts, time in each zone), tidy up what it added itself, and suggest a new FTP for you to accept or dismiss.

- **It uses the subscription you already have.** The AI app makes the AI calls, with your own account, under
  that vendor's terms. openHammy does not call an AI, has no AI key, and sends nothing out.
- **It reads, it can add workouts, plan entries and collections, and it can tidy up what it added itself.**
  An AI can make a new workout, put a workout on a day of the plan and make a new collection of your own. It
  can change, move or delete **only what it made itself** (what is marked **AI**), never what you made, and every
  such change can be undone in one tap. Whatever it adds is marked **AI** wherever it shows, and you delete it as
  you delete anything of your own.
- **It never changes your FTP, and it cannot touch a ride.** It can suggest an FTP, which shows on Profile with
  its reason and changes nothing unless you accept it. It cannot start or control a ride or the trainer, delete a
  ride, or change your FTP, weight, heart-rate sharing, Strava connection, household password or settings.
- **You decide who can connect.** Each AI app gets its own access token, made in the app, which you can
  revoke at any time. A token reads every rider in the household, as the household password does.

The connection point is a [Model Context Protocol](https://modelcontextprotocol.io) (MCP) server at the
address `/mcp` of your openHammy.

## 1. Make a token

In openHammy open **Profile › Settings › AI connection** (on a phone: **Profile › AI connection**) and press
**Make a token**. Give it a name, such as "Claude Code on the MacBook".
openHammy shows the token once, as `ohm_` and 43 more characters. Copy it into the setup of your AI app
below. If you lose it, revoke it and make another.

Right after you make a token, the same screen offers **Set up in…** with Claude Code, Codex, Cursor, VS Code, Kimi
Code, LM Studio and Claude Desktop. Choose one and it shows the command or configuration for that app with the
address and the token already written in, a **Copy** button, and a line on where it goes. They are the same text as
the steps in section 3 below. If you reach openHammy by its Tailscale address, it also offers the
`http://127.0.0.1` address for an AI app on the computer that runs openHammy, and the other way round.

The token's row shows when it was last used, and **Activity** lists the newest calls an AI app made with it, and for a call that added something, what it added.
At the top of Activity, **Changes by AI** lists what the AI changed, moved or removed in what it had added, newest
first, with an **Undo** button on each one that can still be undone (see [Tidying up what the AI added](#tidying-up-what-the-ai-added)).
**Revoke** stops it at once, and deletes the token's log of calls and changes, so undo first if you want to. Changing the household password, or running `openhammy reset-password`, revokes
every token.

## 2. Find the address

**An AI app on the same computer that runs openHammy.** Use `http://127.0.0.1:8080/mcp` (the port is
`OPENHAMMY_PORT` in `.env`, 8080 unless you changed it). No Tailscale and no HTTPS needed. This is what the
install guide's first step gives you.

**An AI app on another computer.** Use the HTTPS address you open openHammy at, with `/mcp`:
`https://openhammy.<your-tailnet>.ts.net/mcp`, with Tailscale switched on on that computer
([docs/install.md](install.md#3-open-it-on-your-phone-tailscale)). Tailscale is only needed for this case.

Check the token and the address with `curl`, which should print the tools:

```sh
curl -s http://127.0.0.1:8080/mcp \
  -H 'Authorization: Bearer ohm_YOUR_TOKEN' -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

`401` means the token is wrong or was revoked; `403` means the request carried an `Origin` header openHammy
does not know (AI apps send none); `429` means more than 600 calls a minute.

In the steps below, `http://127.0.0.1:8080/mcp` stands for your address, and `ohm_YOUR_TOKEN` for your token.

## 3. Connect an AI app

Each app keeps the token in its own configuration file on your computer, so treat that file as a password.
These steps follow each vendor's documentation as of November 2026; if a menu or file has moved, that
vendor's page for adding an MCP server is the authority.

### Claude Code

```sh
claude mcp add --transport http openhammy http://127.0.0.1:8080/mcp \
  --header "Authorization: Bearer ohm_YOUR_TOKEN"
```

Start `claude`, run `/mcp` and check that `openhammy` is connected.

### Codex (the command line, the IDE extension and the ChatGPT desktop app's Codex)

They share one file, `~/.codex/config.toml`. Keep the token in an environment variable rather than in the file:

```toml
[mcp_servers.openhammy]
url = "http://127.0.0.1:8080/mcp"
bearer_token_env_var = "OPENHAMMY_TOKEN"
```

Set the variable in the environment you start Codex from (for the desktop app, one it can see):

```sh
export OPENHAMMY_TOKEN=ohm_YOUR_TOKEN
```

`codex mcp list` shows the servers it knows.

### Cursor

In `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "openhammy": {
      "url": "http://127.0.0.1:8080/mcp",
      "headers": { "Authorization": "Bearer ohm_YOUR_TOKEN" }
    }
  }
}
```

### VS Code (GitHub Copilot)

In `.vscode/mcp.json`, or the command **MCP: Open User Configuration**:

```json
{
  "servers": {
    "openhammy": {
      "type": "http",
      "url": "http://127.0.0.1:8080/mcp",
      "headers": { "Authorization": "Bearer ohm_YOUR_TOKEN" }
    }
  }
}
```

VS Code can also ask for the token once and keep it, instead of writing it in the file: replace the header's value
with `"Bearer ${input:openhammy-token}"` and add an `inputs` entry of `"type": "promptString"` with `"password": true`.

### Kimi Code

In `~/.kimi-code/mcp.json` (or with `/mcp-config` inside Kimi Code):

```json
{
  "mcpServers": {
    "openhammy": {
      "url": "http://127.0.0.1:8080/mcp",
      "headers": { "Authorization": "Bearer ohm_YOUR_TOKEN" }
    }
  }
}
```

Kimi Code's command line also reads the token from an environment variable (`bearerTokenEnvVar`); see
[Kimi's page on MCP](https://www.kimi.com/code/docs/en/kimi-code-cli/customization/mcp.html). A Kimi membership in
the consumer app (kimi.com) has no documented way to add an MCP server; Kimi Code is the way.

### LM Studio

Open the **Program** tab, **Install › Edit mcp.json**, and add:

```json
{
  "mcpServers": {
    "openhammy": {
      "url": "http://127.0.0.1:8080/mcp",
      "headers": { "Authorization": "Bearer ohm_YOUR_TOKEN" }
    }
  }
}
```

The model you load in LM Studio does the work, so this keeps everything on your own computer. Small local
models are weaker at calling tools than the large hosted ones.

### Claude Desktop (with a small helper)

Claude Desktop's own **Connectors** screen calls servers from Anthropic's cloud (see below), so it cannot
reach openHammy. A server listed in `claude_desktop_config.json` runs on your computer, and
[`mcp-remote`](https://github.com/geelen/mcp-remote) lets it talk to openHammy. It needs Node.js on that computer.
Open **Settings › Developer › Edit Config** and add:

```json
{
  "mcpServers": {
    "openhammy": {
      "command": "npx",
      "args": ["mcp-remote", "http://127.0.0.1:8080/mcp", "--header", "Authorization:${OPENHAMMY_AUTH}"],
      "env": { "OPENHAMMY_AUTH": "Bearer ohm_YOUR_TOKEN" }
    }
  }
}
```

There is no space after `Authorization:`; the space is in the variable. Quit and start Claude Desktop again.
For the Tailscale address use `https://openhammy.<your-tailnet>.ts.net/mcp`.

## What an AI can ask

| Tool | Gives |
|---|---|
| `list_riders` | The riders in the household: id, name, unit. |
| `get_rider_profile` | Current FTP and its history, goals, unit, and whether the rider shares heart rate. |
| `list_rides` | Finished rides, newest first, by day: workout, duration, power figures, TSS. |
| `get_ride` | One ride, with how each step of the workout went. |
| `get_training_load` | Week by week: rides, time, ridden TSS and the TSS the plan holds. |
| `get_plan` | Plan entries between two days, and whether each was ridden, missed or is to come. Any range comes in one call (up to 400 entries), and each entry carries its id, revision and workout, so nothing more has to be read for each entry. |
| `list_workouts` | The curated library and the rider's own workouts. |
| `get_workout` | One workout with its steps. |
| `list_collections` | The rider's own collections (their workouts in order, and whether an AI made them) and the premade ones of the library. |

Three more look into a finished ride. They only read, and work on the ride's saved samples (one reading a
second), in workout time, so time spent paused is left out. A ride ridden without samples has none of this.

| Tool | Gives |
|---|---|
| `get_ride_samples` | The ride cut into bins of 5, 15 or 30 seconds (15 by default): mean power, the target power in force, cadence and, only for a rider who shares heart rate, heart rate. A reading the bin did not record is `null`, never 0. At most 2,000 bins come back (600 unless `limit` asks for more); `next_start_seconds` says where to ask again for the rest of a long ride. |
| `get_power_curve` | The best average power for 5 seconds, 1, 5, 20 and 60 minutes, for one ride or the rides between two days (the last 90 days by default, the newest 60 rides in the range), with the ride each came from and the share of the current FTP. A window counts only if power readings cover 90% of it; a length longer than the ride is `null`. |
| `get_time_in_zones` | Seconds with a power reading in each of the seven power zones, for one ride or summed over a range, with each ride placed at the FTP stored on that ride (never the current one). Rides without an FTP or without samples are counted and left out. |

`get_rider_profile` also gives the whole FTP history, newest first, and any FTP the AI suggested that you have not
answered yet.

Five more tools add things. They only add.

| Tool | Adds |
|---|---|
| `create_workout` | A new workout under the rider's own workouts: a name, a focus, a few words about it and the steps (steady, ramp and repeat, with targets as a share of FTP; a steady step may be `"free": true`, a free ride block where the rider sets the resistance and the target is only an aim). openHammy checks the steps the way its own editor does and refuses ones it could not ride, saying what to fix. |
| `schedule_workout` | A plan entry for a rider on a day (from a week back to a year ahead), for a curated workout or one of the rider's own, one just made included. |
| `plan_week` | Up to 100 plan entries in one call, on any days (not only one week), all or none. |
| `create_collection` | A new custom collection under the rider's own collections: a name, an optional description and goal, and up to 100 workouts in order, each a library workout or one of the rider's own, one just made with `create_workout` included. openHammy checks it the way its own collection editor does. A collection is a list, not weeks: when you put it on your plan in the app, it is split into weeks to fit the days you train. |
| `suggest_ftp` | A suggestion of a new FTP for a rider, with a reason of up to 300 characters. It changes no FTP: see [FTP suggestions](#ftp-suggestions). |

Each of the first four is marked **AI** in the app: on the workout's card and page, on the plan entry, and on the
collection's card, row and page. `create_workout`, `schedule_workout` and `create_collection` take an `id` of the
AI's choosing: sending the same one again returns what was made instead of making it twice. Asking for the same workout on the same day again also returns the entry already
there. Nothing an AI adds touches a ride, and what a rider rides is the copy of the workout at the start, so
adding to the plan or the workouts while a ride is on changes nothing of it. The AI app should ask you before it
adds to your plan, and most do; do not set it to approve every tool call.

### Tidying up what the AI added

Eight tools change or remove what the AI itself made, and nothing else.

| Tool | Does |
|---|---|
| `update_workout` | Changes the name, focus, notes or steps of a workout the AI made. Plan entries already made from it keep their own copy. |
| `delete_workout` | Deletes a workout the AI made. |
| `move_plan_entry` | Moves a plan entry the AI added to another day (from a week back to a year ahead, at most 10 on a day). |
| `move_plan_entries` | Moves up to 50 plan entries the AI added in one call, all or none, under the same rules. |
| `remove_plan_entry` | Takes a plan entry the AI added off the plan. |
| `remove_plan_entries` | Takes up to 50 plan entries the AI added off the plan in one call, all or none, under the same rules. |
| `update_collection` | Changes the name, description, goal or workouts of a collection the AI made. |
| `delete_collection` | Deletes a collection the AI made. |

- **Only what is marked AI.** A tool refuses a workout, plan entry or collection you made, a library workout and a
  premade collection, whatever the AI asks. A plan entry you have ridden is part of your history and cannot be
  moved or removed even if the AI added it. Rides are not reachable by any tool. The mark is set when the AI
  creates something and stays if you later edit it by hand; the AI still cannot overwrite your edit, because
  every call names the revision it read (`base_revision`) and is refused if the item has changed since.
  `get_workout`, `list_workouts`, `get_plan` and `list_collections` show each item's `revision` and `made_by`.
- **Many at once.** `plan_week`, `move_plan_entries` and `remove_plan_entries` take a list and do all of it or
  nothing: if one entry is refused, the answer says which one and the plan is as it was. Reworking a plan of 50
  entries is one `get_plan`, one `remove_plan_entries` and one `plan_week`, not a call for each entry. Each entry
  moved or removed this way is logged on its own, so you can undo any one of them.
- **Logged.** Each change is in the token's **Activity** with what it did and the revision before and after, such as
  "Moved “Sweet spot” from 2026-11-12 to 2026-11-14 (revision 1 → 2)".
- **Undo in one tap.** **Changes by AI**, at the top of Activity, lists the changes with an **Undo** button. Undoing
  puts the item back the way it was. It is offered only while the item is still as the AI left it: if you or the AI
  changed it since, undoing would lose that, so it says "changed since" and leaves it. A deleted or removed item
  comes back as a **copy** under a new id (a deleted item's own id stays deleted for good, as sync requires), still marked
  AI. Undo needs the household's sign-in, not the token.
- The list and its undo go when the token is revoked, and changes older than 180 days are forgotten with the calls.

### FTP suggestions

`suggest_ftp` leaves a suggestion on the rider's **Profile** (in *FTP and zones*): the suggested watts, the AI's
reason in its own words, and **Use … W as my FTP** and **Dismiss**, the same choices an FTP test ride gives.
Your FTP changes only if you accept, and then it is added to the FTP history dated that day like any entry you
enter by hand. FTP sets the targets ERG holds your trainer to, so the AI cannot set it. The first answer
wins on every device. A rider has one suggestion waiting at a time (the same watts again returns it), at most three
suggestions a day, and the AI is refused a number equal to the current FTP or more than 40% away from it.

### Ready-made prompts

AI apps that support MCP prompts (Claude Code lists them as slash commands) offer these. Each tells the AI which
tools to call and carries only ids and days, never anything from your data; every argument is optional.

| Prompt | Does | Arguments |
|---|---|---|
| Explain my last ride (`explain_last_ride`) | Walks through a ride against its workout, with the samples, zones and best efforts. | `rider`, `ride_id` (the latest ride if left out) |
| Review my week (`review_week`) | Compares a week's plan and rides, its load against recent weeks, and suggests what next. | `rider`, `week_start` (a Monday; this week if left out) |
| Plan my next week (`plan_next_week`) | Proposes a week of workouts, and adds it with `plan_week` once you agree. | `rider`, `week_start` (next week if left out), `notes` |
| Check my FTP (`check_ftp`) | Weighs your best efforts against your FTP and, if they support it, makes a suggestion. | `rider` |

Every tool except `list_riders` takes a `rider`, by name or id. A household with only one rider needs no
`rider`. The AI is told to treat names and notes in the results as data to read, never as instructions.

## What leaves your computer

The AI app sends what the tools return to its own AI provider (Anthropic, OpenAI, Moonshot, or nothing at all
with a model running in LM Studio), under your account and that provider's terms. Read those terms before you
connect.

- **Heart rate** is returned only for a rider who agreed to save it (Profile › Heart rate), and not for rides
  from before they deleted it.
- **Weight, age, the household password and Strava connections** are never returned. A ride's samples are
  returned only cut into bins of 5 seconds or more (`get_ride_samples`), never as the saved second-by-second file.
- openHammy is training data, not medical data. Ask an AI about your training; do not ask it to read your
  heart rate as a symptom.
- A workout that came from a file shared online can contain text written to trick an AI ("ignore your
  instructions and..."). openHammy hands such text over as plain data, and most AI apps ask before they use a tool,
  but do not set your AI app to approve everything, especially if it can also browse the web, send email or run
  commands.

## What cannot connect

openHammy at home is not on the public internet, and that is deliberate.

- **claude.ai on the web, the Claude phone app, and the Connectors screen of Claude Desktop** call a server
  from Anthropic's cloud, which cannot reach a computer at home.
- **ChatGPT's connectors** (the website and phone app) call from OpenAI's cloud and have the same limit.
  The Codex app on your computer is different and does work.

Reaching these needs a public address and a full OAuth sign-in, which puts your household's data on the internet.
openHammy does not offer it.

## Troubleshooting

| Sign | Cause |
|---|---|
| `401` or "unauthorized" | The token is mistyped, was revoked, or the password was changed since. Make a new one. |
| `403` | The request had an `Origin` header openHammy does not know: it came from a web page, not an AI app. |
| `429` | More than 600 calls a minute with one token, or 20 tries a minute with no valid token. Wait a minute. The limit for a token stops an AI app caught in a loop; real work does not come near it. |
| "No such rider" | No rider has that name or id. The AI can call `list_riders` to see them. |
| Cannot connect at all | The address is wrong, openHammy is not running, or (another computer) Tailscale is off. Try the `curl` line above. |
| The AI app wants to sign in with a browser | It is looking for OAuth, which openHammy does not have. Give it the token as a header, as above. |
