# pi-auto-session-name

Pi extension that automatically names a session after its first turn, using the first user message.

- Runs once per session on `agent_settled`.
- Bare `/name` regenerates the name from the current conversation (wraps the TUI editor's submit handler).
- Never overwrites a name set via `/name <name>`, `--name`, or `pi.setSessionName()`.
- Silently skips on error or when the current model has no configured auth.

Enable in `~/.pi/agent/settings.json`:

```json
{
  "extensions": ["/home/zjw/projects/pi-auto-session-name"]
}
```

Development:

```bash
npm install
npm run typecheck
npm run check
```
