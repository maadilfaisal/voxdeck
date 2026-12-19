# Security and privacy

VoxDeck is an experimental desktop controller. It can operate with your account’s privileges. Anyone or anything audible to a listening microphone can issue a command. Pause it before calls, shared media, confidential work or leaving your computer unattended.

- Start the app as a normal user. Never use sudo to run the installer or desktop app.
- For local commands, microphone audio is processed on the machine. As configured by the launcher, speech requests use a random per-session token on loopback and a private Unix socket. Code running as the same user is inside the trust boundary.
- The action history may contain typed text, search terms or other private information. The launcher uses a temporary runtime directory and cleans it up on normal exit. A crash may leave files behind. Settings and provider credentials are separate from the checkout.
- Websites, search engines and applications receive the requests you direct to them. Optional providers can receive tasks, screenshots, action history and, in live modes, audio. Redaction cannot detect every secret. Avoid sensitive screens and do not dictate passwords.
- Review every approval. Firefox’s explicit full-quit action can close all tabs without prompting. A stop action prevents future steps but cannot undo completed actions.
- Never share raw logs, recordings, screenshots with private data, environment files, tokens or provider settings in an issue.

Report vulnerabilities through [GitHub private vulnerability reporting](https://github.com/maadilfaisal/voxdeck/security/advisories/new). Include the version, impact and a minimal synthetic reproduction. If private reporting is unavailable, ask for a private contact channel in a public issue without disclosing the vulnerability.
