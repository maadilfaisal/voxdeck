"""Install a freedesktop launcher without granting elevated permissions."""
from pathlib import Path
import os

root = Path(__file__).resolve().parents[1]
directory = Path(os.getenv("XDG_DATA_HOME", Path.home() / ".local/share")) / "applications"
directory.mkdir(exist_ok=True, parents=True)
script = str(root / "scripts/run.py")
if any(c in script for c in '\n\r%"$\x60\\'):
    raise SystemExit("Use a checkout path without desktop entry escape characters.")
entry = directory / "voxdeck.desktop"
entry.write_text(f"""[Desktop Entry]
Type=Application
Name=VoxDeck
Comment=Local English voice control for Ubuntu
Exec=/usr/bin/python3 "{script}"
Icon=audio-input-microphone
Terminal=false
Categories=Utility;Accessibility;
StartupWMClass=VoxDeck
""")
print(f"Installed {entry}")
