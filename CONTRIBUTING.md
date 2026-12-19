# Contributing

Start with the [architecture guide](docs/architecture.md). A text-only checkout is enough for most command-routing changes.

```bash
npm ci --ignore-scripts --omit=optional
npm run build:native
npm test
python3 -m compileall -q native scripts speech
```

Use a feature branch. Describe the command, expected behavior, actual behavior and Ubuntu desktop session. Add a regression test using synthetic input and fake executors. Tests should not open real apps, contact a search provider, record a microphone or change a user’s windows.

Keep untrusted speech out of shell commands. Preserve approval checks, cancellation, focus verification and duplicate guards. A failed or uncertain dispatch must not trigger a blind replay. For speech changes, compare transcript errors as well as timing. Report the hardware, sample count, endpoint and measurement boundaries.

For desktop smoke testing, run the full installer and `npm start -- --smoke` in a disposable session. Do not attach raw desktop logs to a pull request.
