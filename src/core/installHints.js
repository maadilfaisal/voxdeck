"use strict";
/** OS-aware install hints for optional and required environment checks. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseOsRelease = parseOsRelease;
exports.createInstallContext = createInstallContext;
exports.installHintFor = installHintFor;
exports.genericInstallHint = genericInstallHint;
const MANAGER_LABEL = {
    apt: "apt",
    dnf: "dnf",
    pacman: "pacman",
    zypper: "zypper",
    apk: "apk",
    brew: "Homebrew",
    winget: "winget",
    choco: "Chocolatey",
    scoop: "Scoop",
};
const PACKAGES = {
    tesseract: {
        apt: ["tesseract-ocr"],
        dnf: ["tesseract"],
        pacman: ["tesseract", "tesseract-data-eng"],
        zypper: ["tesseract-ocr"],
        apk: ["tesseract-ocr"],
        brew: ["tesseract"],
        winget: ["UB-Mannheim.TesseractOCR"],
        choco: ["tesseract"],
        scoop: ["tesseract"],
    },
    atspi: {
        apt: ["python3-gi", "gir1.2-atspi-2.0"],
        dnf: ["python3-gobject", "at-spi2-core"],
        pacman: ["python-gobject", "at-spi2-core"],
        zypper: ["python3-gobject", "typelib-1_0-Atspi-2_0"],
        apk: ["py3-gobject3", "at-spi2-core"],
    },
    gstreamer: {
        apt: ["gstreamer1.0-pipewire", "gstreamer1.0-tools"],
        dnf: ["gstreamer1-plugin-pipewire", "gstreamer1-tools"],
        pacman: ["gst-plugin-pipewire", "gstreamer"],
        zypper: ["gstreamer-plugins-pipewire", "gstreamer-tools"],
        apk: ["gst-plugin-pipewire", "gstreamer-tools"],
    },
    ffmpeg: {
        apt: ["ffmpeg"],
        dnf: ["ffmpeg"],
        pacman: ["ffmpeg"],
        zypper: ["ffmpeg"],
        apk: ["ffmpeg"],
        brew: ["ffmpeg"],
        winget: ["Gyan.FFmpeg"],
        choco: ["ffmpeg"],
        scoop: ["ffmpeg"],
    },
    portal: {
        apt: ["xdg-desktop-portal", "xdg-desktop-portal-gnome"],
        dnf: ["xdg-desktop-portal", "xdg-desktop-portal-gnome"],
        pacman: ["xdg-desktop-portal", "xdg-desktop-portal-gnome"],
        zypper: ["xdg-desktop-portal", "xdg-desktop-portal-gnome"],
        apk: ["xdg-desktop-portal"],
    },
};
function parseOsRelease(text) {
    let id = "";
    let like = [];
    for (const raw of (text || "").split(/\r?\n/)) {
        const line = raw.trim();
        if (line.startsWith("ID="))
            id = line.slice(3).replace(/["']/g, "").trim().toLowerCase();
        else if (line.startsWith("ID_LIKE="))
            like = line.slice(8).replace(/["']/g, "").trim().toLowerCase().split(/\s+/).filter(Boolean);
    }
    return { id, like };
}
const LINUX_FALLBACK_ORDER = ["apt", "dnf", "pacman", "zypper", "apk"];
const LINUX_FAMILIES = {
    debian: ["apt"],
    ubuntu: ["apt"],
    linuxmint: ["apt"],
    pop: ["apt"],
    elementary: ["apt"],
    fedora: ["dnf"],
    rhel: ["dnf"],
    centos: ["dnf"],
    rocky: ["dnf"],
    alma: ["dnf"],
    arch: ["pacman"],
    manjaro: ["pacman"],
    endeavouros: ["pacman"],
    opensuse: ["zypper"],
    suse: ["zypper"],
    alpine: ["apk"],
};
function createInstallContext(platform, osReleaseText, availableManagers, hasPkexec, isPackagedAppImage = false) {
    const { id, like } = parseOsRelease(osReleaseText);
    const families = [id, ...like];
    let ordered = [];
    for (const fam of families) {
        for (const m of LINUX_FAMILIES[fam] || []) {
            if (!ordered.includes(m))
                ordered.push(m);
        }
    }
    for (const fallback of LINUX_FALLBACK_ORDER) {
        if (!ordered.includes(fallback))
            ordered.push(fallback);
    }
    // Only managers that actually exist on the system are candidates.
    ordered = ordered.filter((m) => availableManagers.includes(m));
    if (platform === "darwin")
        ordered = ["brew"].filter((m) => availableManagers.includes(m));
    if (platform === "win32") {
        ordered = ["winget", "choco", "scoop"].filter((m) => availableManagers.includes(m));
    }
    return { platform, distroId: id, distroLike: like, managers: ordered, hasPkexec, isPackagedAppImage };
}
function buildCommand(manager, pkgs) {
    if (!pkgs.length)
        return null;
    const joined = pkgs.join(" ");
    switch (manager) {
        case "apt": {
            const auto = `apt-get update && apt-get install -y ${joined}`;
            return { command: `sudo ${auto}`, autoCommand: auto, elevated: true };
        }
        case "dnf": {
            const auto = `dnf install -y ${joined}`;
            return { command: `sudo ${auto}`, autoCommand: auto, elevated: true };
        }
        case "pacman": {
            const auto = `pacman -S --needed --noconfirm ${joined}`;
            return { command: `sudo ${auto}`, autoCommand: auto, elevated: true };
        }
        case "zypper": {
            const auto = `zypper --non-interactive install ${joined}`;
            return { command: `sudo ${auto}`, autoCommand: auto, elevated: true };
        }
        case "apk": {
            const auto = `apk add ${joined}`;
            return { command: `sudo ${auto}`, autoCommand: auto, elevated: true };
        }
        case "brew": {
            const auto = `brew install ${joined}`;
            return { command: auto, autoCommand: auto, elevated: false };
        }
        case "winget": {
            const specs = pkgs.map((p) => `--id ${p} -e`).join(" ");
            const auto = `winget install ${specs} --accept-package-agreements --accept-source-agreements`;
            return { command: auto, autoCommand: auto, elevated: false };
        }
        case "choco": {
            const auto = `choco install -y ${joined}`;
            return { command: auto, autoCommand: auto, elevated: false };
        }
        case "scoop": {
            const auto = `scoop install ${joined}`;
            return { command: auto, autoCommand: auto, elevated: false };
        }
    }
}
function installHintFor(checkId, ctx) {
    const table = PACKAGES[checkId];
    if (!table)
        return null;
    for (const manager of ctx.managers) {
        const pkgs = table[manager];
        if (!pkgs)
            continue;
        const built = buildCommand(manager, pkgs);
        if (!built)
            continue;
        const canAutoInstall = built.elevated ? ctx.hasPkexec : true;
        return {
            checkId,
            manager,
            command: built.command,
            autoCommand: built.autoCommand,
            elevated: built.elevated,
            canAutoInstall,
            label: MANAGER_LABEL[manager],
        };
    }
    return null;
}
/** Build a human-readable hint when no package manager was detected. */
function genericInstallHint(checkId) {
    const table = PACKAGES[checkId];
    if (!table)
        return null;
    const first = Object.values(table)[0];
    return first ? first.join(" ") : null;
}
