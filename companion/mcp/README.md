# Whatsit MCP server

This server lets a speech therapist's AI assistant see how naming practice is going at home, and choose the words the glasses practise next. It runs over stdio.

| Tool | What it returns |
| --- | --- |
| `get_progress({ home_id = "demo-home", days = 7 })` | For each day and word: attempts, how many were named unaided, the least help needed, and the last thing said. Comes with a one-paragraph plain-English summary. |
| `recent_attempts({ home_id, limit = 20 })` | The latest attempts, newest first, with what was said, what kind of answer it was, and how much help it took. |
| `set_words({ home_id, words, day? })` | Saves the words for a day (today by default) through the `set-targets` edge function, and returns the saved row. If the Lens is running, the glasses switch to the new words straight away. |

Reads go through the public REST API with the publishable key, which row level security keeps read-only for words. `set_words` needs `THERAPIST_TOKEN`.

## Build

```bash
cd companion/mcp
npm install
npm run build      # writes dist/index.js (dist/ is not committed)
npm run smoke      # starts the server, sends initialize, tools/list, get_progress, recent_attempts
```

When the server runs from this checkout, it also reads `companion/.env`, so the token does not have to be repeated in the assistant's config.

## Connect it

Replace `<companion>` with the absolute path to this `companion` folder. Use forward slashes on Windows too, for example `C:/code/whatsit/companion`.

**Claude Code**

```bash
claude mcp add whatsit \
  -e THERAPIST_TOKEN=<therapist token> \
  -e WHATSIT_HOME_ID=demo-home \
  -- node <companion>/mcp/dist/index.js
```

**Claude Desktop**: add this to `claude_desktop_config.json`, then restart the app.

```json
{
  "mcpServers": {
    "whatsit": {
      "command": "node",
      "args": ["<companion>/mcp/dist/index.js"],
      "env": {
        "THERAPIST_TOKEN": "<therapist token>",
        "WHATSIT_HOME_ID": "demo-home"
      }
    }
  }
}
```

Optional variables are `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (default: the public demo backend), plus `WHATSIT_TIMEZONE` (default: this machine's time zone).

## Things to ask

- "How did this week go for demo-home?"
- "Which words still need the first sound?"
- "Show me the last ten tries."
- "Set tomorrow's words to kettle, mug, fork, plate and bowl."
