# Synkra Hub

A local dashboard for a folder of project notes, plus a Python daemon (the "autopilot") that starts the automated steps of a pipeline and stops where a person has to approve something.

The notes are plain markdown files, one per project. Each can carry a small YAML block with status, links and tasks. A parser turns those files into JSON for a React app, and edits made in the UI are written back into the YAML block without touching the prose. The autopilot reads the state of each pipeline from a probe, starts the steps that are code or AI, and lists what is waiting for a person.

## Features

- Overview page: counters, overall progress, upcoming due dates, reminders, project grid with sort, filter and density.
- Project page: description, typed links, tasks as a list or a board, progress.
- Links page, cross-project Kanban board with drag and drop, command palette (Ctrl/Cmd+K), dark and light theme.
- Autopilot screens: a map of each loop, an inbox of items waiting for a person, per-project mode (`autonomo`, `observar`, `pausado`), per-stage owner.
- A recurring-process list ("Empresa") with owner, cadence and a "done" mark per period (cloud mode).
- Optional cloud mirror: a login-protected copy of the autopilot views on Supabase plus any static host, with a queue so buttons clicked there run on the local machine.

## How it works

```
examples/memory/*.md ──(tools/sync.ts)──► src/data/hub-data.json ──► React app (Vite, :5273)
        ▲                                                              │
        └──────── tools/server.ts (write-back, :5274) ◄────────────────┘

loops/*.yaml ──► autopilot daemon (Python) ──► API (FastAPI, :5296) ──► same React app
                    │  probe `arquivo` reads examples/dados/<project>.json
                    │  runs the actions in loops/_acoes.yaml (`claude -p ...` or a command)
                    └─► optional worker: pushes a snapshot to Supabase, pulls queued commands
```

## Requirements

- Node.js 22 (see `.node-version`) and npm.
- Python 3.12 or newer for the autopilot (developed on 3.14): `pip install -r requirements.txt` installs PyYAML, FastAPI, uvicorn and httpx.
- The scheduled-task and firewall helpers in `scripts/` and `iniciar.bat` are Windows only. The rest runs anywhere.
- The Claude Code CLI (`claude`), installed and signed in, only for stages whose action is `claude -p`.

## Getting started

```bash
git clone https://github.com/KaubyOficial/synkra-hub-public.git
cd synkra-hub-public
npm install
pip install -r requirements.txt
```

The repository ships with invented sample data (`examples/`), so everything below works out of the box:

```bash
npm run sync                  # examples/memory/*.md -> src/data/hub-data.json
npm run server                # write-back API for the notes (port 5274), second terminal
npx vite                      # http://localhost:5273
python -m autopilot api       # autopilot API (port 5296), third terminal
python -m autopilot inbox     # what is waiting for a person
python -m autopilot status    # stage of each item
```

`npm run hub` starts watch, server, API and Vite together (on Windows, `iniciar.bat` does that and opens the browser).

To use your own notes, point `SYNKRA_MEMORY_DIR` at a folder that has a `projects/` subfolder with one `.md` file per project (and optionally a `MEMORY.md` index), or pass it as an argument: `npm run sync -- /path/to/memory`. To use your own pending list, set `SYNKRA_PENDENCIAS` to a markdown file shaped like `examples/PENDENCIAS.md`.

To see the cloud view without any account, run `npm run dev:nuvem` (http://localhost:5275). It uses an in-memory fake Supabase with sample data.

### Project notes format

Add a block right after the `#` title of `projects/<name>.md`. Full contract in [docs/hub-schema.md](docs/hub-schema.md) (Portuguese).

```yaml
<!-- hub:start -->
status: active            # active | wip | blocked | done | idea | paused
progress: auto            # 0-100, or "auto" = done tasks / total tasks
owner: Alice              # free text
tags: [video, content]
links:
  - { label: "Channel", url: "https://example.com", type: youtube }
tasks:
  - { title: "Publish", status: doing, due: 2026-06-20 }
  - { title: "Script", status: done }
<!-- hub:end -->
```

Files without the block still appear, marked `needs-hub`. An invalid block fails the sync with `file:line`.

## People

The people who receive work are defined once, in `pessoas.json`:

```json
{
  "principal": "person_a",
  "pessoas": [
    { "id": "person_a", "nome": "Alex", "apelidos": [] },
    { "id": "person_b", "nome": "Sam", "apelidos": ["a sócia"] }
  ]
}
```

- `id` is the key the autopilot puts on every item (`dono`) and the value stored in the database.
- `nome` is the name shown in the UI; a cloud account is matched to a person by its first name.
- `apelidos` are the phrases a loop uses in `quem:` to point at that person (matched as whole words, ignoring accents and case).
- `principal` owns every `humano` stage and every stopped item; it is also who the local hub treats as "you".

Python (`autopilot/pessoas.py`) and the web app (`src/lib/pessoa.ts`) read this file. The SQL migration `supabase/migrations/0002_donos_processos.sql` repeats the ids in its `check (...)` constraints, so if you change an id you must change them there too; `tests/test_pessoas_config.py` and `src/lib/pessoa.test.ts` fail when the config and the migration disagree. The web UI is built for exactly two people.

## Loops

A loop is a YAML file in `loops/` describing the stages an item goes through, who acts on each (`ia`, `codigo`, `humano`, `terceiro`) and which named action runs. `loops/_global.yaml` sets the mode of each project, concurrency limits and paths (relative paths count from the repository root); `loops/_acoes.yaml` lists the actions. The two example loops are:

- `artigos`: draft (AI) -> review (person A, buttons `aprovar` / `ajustes`) -> publish (code) -> check (person B) -> done.
- `tarefas`: one human gate with a `feito` button.

Their items come from `examples/dados/<project>.json` through the `arquivo` probe (`autopilot/sondas/arquivo.py`); a button whose mark is `<stage>_ok` moves the item to the next stage. Both projects start in `observar` mode, so nothing is started until you set `autonomo` in `_global.yaml`.

Adding a loop: write `loops/<project>.yaml`, add its mode to `_global.yaml`, add a probe in `autopilot/sondas/` if the state lives somewhere else and register it in `autopilot/tick.py`, then run `python -m autopilot.registro --check`.

## Configuration

Copy `.env.example` to `.env` (ignored by git). All variables are optional for the local hub.

| Variable | Used by | Purpose |
|---|---|---|
| `SYNKRA_TOKEN` | API, Vite | Password for use from another device. Without it the API and the dev server answer only `localhost` / `127.0.0.1`. |
| `SYNKRA_MEMORY_DIR` | sync, server | Folder of project notes (default `examples/memory`). |
| `SYNKRA_PENDENCIAS` | API | Pending-list markdown file (default `examples/PENDENCIAS.md`). |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | daemon | Enable the cloud worker. The secret key stays in this file; the browser never receives it. |
| `VITE_MODO` | site build | `nuvem` builds the cloud site (login, reads Supabase); anything else is the local hub. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | site build | Public project URL and anon key for the cloud site. |

### Ports

| Port | Service |
|---|---|
| 5273 | Vite dev server (the UI) |
| 5274 | Notes write-back (Fastify), bound to 127.0.0.1 |
| 5296 | Autopilot API (FastAPI) |
| 5275 | Cloud demo mode (`npm run dev:nuvem`) |

### Access control

With no `SYNKRA_TOKEN`, the autopilot API binds to 127.0.0.1 and rejects requests whose host is not a local name. With a token it binds to 0.0.0.0, writes require the `X-Synkra-Token` header, and reads also accept a `HttpOnly`, `SameSite=Strict` cookie set after login. POST/PUT requests from another origin are refused. The notes write-back never accepts remote clients. On Windows `npm run firewall:liberar` opens the port (run it as administrator).

## Usage

```bash
python -m autopilot inbox               # what is waiting for a person
python -m autopilot status [project]    # stage of each item
python -m autopilot daemon              # the loop (add --simular to only print what it would start)
python -m autopilot pausar | retomar    # stop or resume starting jobs; probes keep running
python -m autopilot parar               # clean daemon exit
python -m autopilot api                 # only the API (port 5296)
python -m autopilot.registro --check    # validate loops/*.yaml
```

`scripts/registrar-task.ps1` registers the daemon as the Windows scheduled task `SynkraAutopilot`. A first start without `estado/controle.json` begins paused, and a restart keeps whatever state was saved. Runtime state goes to `estado/` (SQLite, pause flag, logs, events), which can be deleted to start over after stopping the daemon. Marks that cannot be rebuilt are copied daily to `estado-backup/`. Both are ignored by git. Secrets are redacted from logs, the database and the UI.

### Cloud mirror (optional)

Create a Supabase project, paste `supabase/migrations/0001_base.sql` and then `0002_donos_processos.sql` into the SQL editor, create one Authentication user per person and one row per person in `pessoas`, fill `.env`, and build the site with `VITE_MODO=nuvem`. Nothing in this repository talks to a Supabase project until you do.

## Project structure

```
autopilot/     Python daemon, probes, API, cloud worker, CLI
loops/         loop registry (YAML): stages, gates, buttons, modes
examples/      sample notes, sample item data, sample pending list
pessoas.json   the people (ids, names, nicknames)
src/           React app (views, components, stores, cloud client)
tools/         notes parser, sync, watch, write-back server
supabase/      SQL migrations for the cloud schema (tables, RLS)
tests/         Python tests, Postgres/RLS tests (PGlite), fixtures
e2e/           Playwright specs
docs/          schema of the notes block (Portuguese)
scripts/       Windows helpers (scheduled task, firewall)
```

## Development

```bash
npm test                          # Vitest: parser, round trip, UI, RLS on PGlite (runs `npm run sync` first)
npm run e2e                       # Playwright (e2e:nuvem for the cloud build)
npm run lint
npm run typecheck
npm run build
python -m unittest discover -s tests
```

## Limitations

- The interface and most comments are in Portuguese.
- The web UI is built for two people; the Python side accepts any number listed in `pessoas.json`.
- Windows is the reference platform (scheduled task, firewall helper, process checks); the Python core is portable but untested elsewhere.
- Stages run the Claude Code CLI (`claude -p`), so that must be installed and signed in for AI steps.
- The cloud mirror needs your own Supabase project and a static host.
