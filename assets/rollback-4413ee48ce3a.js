// Keep the single previous release readable by older installer bundles.
// Validate archived releases individually using the normal board-specific checks.
export function rollbackCatalog(data, parseCatalog) {
  const latestPrevious = parseCatalog(data);
  const choices = new Map();
  for (const release of Object.values(latestPrevious)) {
    choices.set(release.board, [release]);
  }
  if (Array.isArray(data.history)) {
    for (const item of data.history) {
      const list = choices.get(item?.board);
      if (!list || list.some(r => r.version === item.version)) continue;
      try {
        const checked = parseCatalog({schema: 1, product: "RickyOS", releases: [item]});
        list.push(checked[item.board]);
      } catch (error) {
        console.warn("Invalid rollback release", error.message);
      }
    }
  }
  return choices;
}

function compare(a, b) {
  const left = a.version.split(".").map(Number);
  const right = b.version.split(".").map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

export function versionPicker(refresh) {
  const group = document.getElementById("version-choice");
  const current = document.getElementById("version-current");
  const previous = document.getElementById("version-previous");
  const select = document.getElementById("rollback-version");
  const single = document.getElementById("version-previous-name");
  const currentName = document.getElementById("version-current-name");
  const placeholder = select.options[0];
  let model;
  let options = [];

  select.addEventListener("change", () => {
    if (select.disabled || !options.some(r => r.version === select.value)) return;
    previous.checked = true;
    refresh();
  });

  return function choose(release, catalog, demo) {
    if (model !== release) {
      model = release;
      current.checked = true;
      options = release && !demo ? (catalog.get(release.board) || [])
        .filter(r => r.board === release.board && r.chipId === release.chipId &&
          r.flashBytes === release.flashBytes && compare(r, release) < 0)
        .sort((a, b) => compare(b, a)) : [];
      // Plus uses the bridge in previous.json as its default rollback.
      // Keep newer archived releases available in descending order.
      if (release?.board === "metalio-plus-s31" && options.length > 1) {
        const bridge = catalog.get(release.board)?.[0];
        const index = options.indexOf(bridge);
        if (index > 0) options.unshift(...options.splice(index, 1));
      }
      select.replaceChildren(placeholder, ...options.map(r => new Option(r.version, r.version)));
      group.hidden = !options.length;
      select.hidden = options.length < 2;
      single.hidden = options.length !== 1;
      single.textContent = options[0]?.version || "";
      currentName.textContent = release?.version || "";
    }
    if (!options.length || !previous.checked) {
      current.checked = true;
      select.value = "";
      return release ?? null;
    }
    const target = options.find(r => r.version === select.value) || options[0];
    select.value = target.version;
    return target;
  };
}
