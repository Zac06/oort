(() => {
  "use strict";

  const REPO = "Zac06/oort";
  const API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
  const RELEASES_URL = `https://github.com/${REPO}/releases`;

  const OS_LABEL = { windows: "Windows", macos: "macOS", linux: "Linux" };
  const OS_COPY = {
    windows: {
      title: "oort for Windows",
      desc: "For 64-bit Windows 10 and 11. Run the setup app to install oort; it will keep itself up to date from signed releases.",
      cmdLabel: "PowerShell",
      button: "Download for Windows",
    },
    macos: {
      title: "oort for macOS",
      desc: "One universal build for Apple silicon and Intel Macs. The disk image opens like any other Mac app.",
      cmdLabel: "Terminal",
      button: "Download for macOS",
    },
    linux: {
      title: "oort for Linux",
      desc: "A portable AppImage for x86_64 desktops: download, make it executable and run. A Debian package is listed beside it.",
      cmdLabel: "Terminal",
      button: "Download for Linux",
    },
  };

  const state = {
    status: "loading", // loading | ready | none | error
    release: null,
    os: "linux",
    detected: "linux",
  };

  const $ = (id) => document.getElementById(id);

  function detectOS() {
    const ua = navigator.userAgent || "";
    const platform = (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || "";
    if (/windows/i.test(platform) || /windows/i.test(ua)) return "windows";
    if (/macintosh|mac os x|macos/i.test(platform) || /macintosh|mac os x/i.test(ua)) return "macos";
    return "linux";
  }

  function userAssets() {
    const assets = (state.release && state.release.assets) || [];
    return assets.filter((a) => !/\.sig$/i.test(a.name) && a.name !== "latest.json");
  }

  function platformAssets(os) {
    const all = userAssets();
    if (os === "windows") return all.filter((a) => /\.(exe|msi)$/i.test(a.name));
    if (os === "macos") return all.filter((a) => /\.dmg$/i.test(a.name));
    return all.filter((a) => /\.(AppImage|deb|rpm)$/i.test(a.name));
  }

  function primaryAsset(os) {
    const list = platformAssets(os);
    if (os === "windows") return list.find((a) => /setup\.exe$/i.test(a.name)) || list.find((a) => /\.msi$/i.test(a.name)) || list[0] || null;
    if (os === "macos") return list.find((a) => /\.dmg$/i.test(a.name)) || list[0] || null;
    return list.find((a) => /\.AppImage$/i.test(a.name)) || list.find((a) => /\.deb$/i.test(a.name)) || list[0] || null;
  }

  function assetKind(name) {
    if (/\.AppImage$/i.test(name)) return "AppImage · portable";
    if (/\.deb$/i.test(name)) return "Debian / Ubuntu package";
    if (/\.rpm$/i.test(name)) return "Fedora / openSUSE package";
    if (/\.msi$/i.test(name)) return "MSI installer";
    if (/\.exe$/i.test(name)) return "Windows setup";
    if (/\.dmg$/i.test(name)) return "Disk image";
    return "Download";
  }

  function downloadLabel(name) {
    const ext = name.toLowerCase().split(".").pop();
    if (ext === "exe") return "Download setup";
    if (ext === "appimage") return "Download AppImage";
    if (["deb", "rpm", "msi", "dmg"].includes(ext)) return `Download .${ext}`;
    return "Download";
  }

  function formatSize(bytes) {
    if (!Number.isFinite(bytes)) return "";
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function buildCommand(os, asset) {
    const url = asset.browser_download_url;
    const name = asset.name;
    if (os === "windows") {
      return `Invoke-WebRequest -Uri "${url}" -OutFile "${name}"\nStart-Process ".\\${name}"`;
    }
    if (os === "macos") {
      return `curl -fLO "${url}"\nopen "${name}"`;
    }
    return `curl -fLO "${url}"\nchmod +x ${name}\n./${name}`;
  }

  function setHidden(el, hidden) {
    if (el) el.hidden = hidden;
  }

  function updateHero() {
    const link = $("hero-download");
    const label = $("hero-download-label");
    if (!link || !label) return;
    if (state.status === "ready") {
      const asset = primaryAsset(state.detected);
      label.textContent = asset ? `Download for ${OS_LABEL[state.detected]}` : "See downloads";
      link.href = asset ? asset.browser_download_url : "#install";
    } else if (state.status === "loading") {
      label.textContent = "Download oort";
      link.href = "#install";
    } else {
      label.textContent = "Build from source";
      link.href = "#install";
    }
  }

  function renderTabs() {
    document.querySelectorAll(".os-tab").forEach((tab) => {
      tab.setAttribute("aria-selected", tab.dataset.os === state.os ? "true" : "false");
    });
  }

  function renderAssetList(os, primary) {
    const list = $("asset-list");
    if (!list) return;
    list.replaceChildren();
    const others = platformAssets(os).filter((a) => !primary || a.name !== primary.name);
    if (others.length === 0) {
      const li = document.createElement("li");
      li.className = "asset-empty";
      li.textContent = "This is the only file for this platform in the latest release.";
      list.appendChild(li);
      return;
    }
    for (const asset of others) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = asset.browser_download_url;
      a.rel = "noopener";
      const main = document.createElement("span");
      main.className = "asset-main";
      const name = document.createElement("span");
      name.className = "asset-name";
      name.textContent = asset.name;
      const kind = document.createElement("span");
      kind.className = "asset-kind";
      kind.textContent = assetKind(asset.name);
      main.append(name, kind);
      const size = document.createElement("span");
      size.className = "asset-size";
      size.textContent = formatSize(asset.size);
      a.append(main, size);
      li.appendChild(a);
      list.appendChild(li);
    }
  }

  function renderPanel() {
    const tabs = document.querySelector(".os-tabs");
    const panel = $("os-panel");
    const loading = $("install-loading");
    const body = $("install-body");
    const missing = $("install-missing");
    const fallback = $("install-fallback");

    if (state.status === "loading") {
      setHidden(tabs, false);
      setHidden(panel, false);
      setHidden(loading, false);
      setHidden(body, true);
      setHidden(missing, true);
      setHidden(fallback, true);
      return;
    }

    if (state.status === "none" || state.status === "error") {
      setHidden(tabs, true);
      setHidden(panel, true);
      setHidden(fallback, false);
      setHidden(loading, true);
      setHidden(body, true);
      setHidden(missing, true);
      if (state.status === "none") {
        $("fallback-title").textContent = "No public release yet.";
        $("fallback-desc").textContent =
          "The first signed build has not been published. Clone the repository and build it yourself with Rust and Node.js 20 or newer — this page fills in downloads automatically once a release appears on GitHub.";
      } else {
        $("fallback-title").textContent = "Couldn't check GitHub right now.";
        $("fallback-desc").textContent =
          "The release lookup did not answer — you may be offline or rate-limited. You can still build from source, or open the releases page in a browser to download a build.";
      }
      return;
    }

    setHidden(tabs, false);
    setHidden(panel, false);
    setHidden(loading, true);
    setHidden(fallback, true);

    const os = state.os;
    const copy = OS_COPY[os];
    const asset = primaryAsset(os);
    if (!asset) {
      setHidden(body, true);
      setHidden(missing, false);
      $("missing-title").textContent = `No ${OS_LABEL[os]} build in ${state.release.tag_name}`;
      $("missing-desc").textContent = `The latest release does not include a ${OS_LABEL[os]} installer. Try another platform, check all releases, or build from source from the repository.`;
      return;
    }

    setHidden(body, false);
    setHidden(missing, true);
    $("install-title").textContent = copy.title;
    $("install-desc").textContent = copy.desc;
    $("release-pill").textContent = `Latest · ${state.release.tag_name}`;
    $("download-primary-label").textContent = downloadLabel(asset.name);
    const primaryLink = $("download-primary");
    primaryLink.href = asset.browser_download_url;
    $("cmd-label").textContent = copy.cmdLabel;
    $("cmd-text").textContent = buildCommand(os, asset);
    $("all-releases-link").href = RELEASES_URL;
    renderAssetList(os, asset);
  }

  function render() {
    renderTabs();
    renderPanel();
    updateHero();
  }

  async function loadRelease() {
    try {
      const res = await fetch(API_URL, {
        headers: { Accept: "application/vnd.github+json" },
        cache: "no-store",
      });
      if (res.status === 404) {
        state.status = "none";
      } else if (!res.ok) {
        state.status = "error";
      } else {
        const data = await res.json();
        if (data && data.tag_name) {
          state.release = data;
          state.status = "ready";
        } else {
          state.status = "none";
        }
      }
    } catch (err) {
      state.status = "error";
    }
    render();
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (err) {
        // fall through to the legacy path
      }
    }
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.top = "-1000px";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch (err) {
      ok = false;
    }
    area.remove();
    return ok;
  }

  const copyTimers = new WeakMap();
  document.addEventListener("click", (event) => {
    const button = event.target instanceof Element ? event.target.closest(".copy-btn") : null;
    if (!button) return;
    const target = $(button.dataset.copy);
    if (!target) return;
    void copyText(target.textContent || "").then((ok) => {
      const label = button.querySelector("span");
      if (!label) return;
      const previous = label.textContent;
      label.textContent = ok ? "Copied" : "Press Ctrl+C";
      button.classList.toggle("copied", ok);
      clearTimeout(copyTimers.get(button));
      copyTimers.set(
        button,
        setTimeout(() => {
          label.textContent = previous;
          button.classList.remove("copied");
        }, 1800),
      );
    });
  });

  document.querySelectorAll(".os-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.os = tab.dataset.os;
      render();
      const primary = state.status === "ready" ? primaryAsset(state.os) : null;
      if (primary) {
        // Keep the button and command reachable after switching tabs.
        const panel = $("os-panel");
        if (panel && panel.getBoundingClientRect().top < 70) {
          panel.scrollIntoView({ block: "nearest" });
        }
      }
    });
  });

  state.detected = detectOS();
  state.os = state.detected;
  const detectedLabel = $("os-detected");
  if (detectedLabel) {
    detectedLabel.textContent = `Detected: ${OS_LABEL[state.detected]}`;
    detectedLabel.hidden = false;
  }
  render();
  void loadRelease();
})();
